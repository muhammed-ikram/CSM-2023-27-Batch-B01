import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../context/AuthContext';
import { ChatPage } from '../pages/ChatPage';
import { clearStoredToken, setStoredToken } from '../lib/api';

describe('Plain-text rendering of untrusted model output', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearStoredToken();
  });

  it('renders HTML tags and script payloads as literal plain text without executing or injecting DOM nodes', async () => {
    const user = userEvent.setup();
    const maliciousAnswer =
      'Hello <img src=x onerror="window.__xss=1" />\n<script>window.__xss=2</script>\n<b>Bold?</b>';

    setStoredToken('valid-token');

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith('/api/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: 'u1',
                name: 'Priya Sharma',
                email: 'employee.eng@nimbus.example',
                role: 'employee',
                department: 'Engineering',
              },
              clearance: 1,
              scope: { maxClassification: 1, departments: ['Engineering', 'all'] },
              readableClassifications: ['Public', 'Internal'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (u.endsWith('/api/meta')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              llmMode: 'mock',
              embedding: { provider: 'mock', model: 'mock', dim: 768 },
              tiers: [],
              limits: { maxMessageChars: 8000, maxAttachments: 3, maxAttachmentChars: 20000 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (u.endsWith('/api/chat')) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const payload = JSON.stringify({
              traceId: 'trace-xss-1',
              sessionId: 'sess-xss-1',
              answer: maliciousAnswer,
              summary: { tier: 'small', model: 'mock-small', cost: 0 },
              traceSaved: true,
            });
            controller.enqueue(encoder.encode(`event: result\ndata: ${payload}\n\n`));
            controller.close();
          },
        });
        return Promise.resolve(
          new Response(stream, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });

    const { container } = render(
      <MemoryRouter>
        <AuthProvider>
          <ChatPage />
        </AuthProvider>
      </MemoryRouter>
    );

    const textarea = screen.getByLabelText('Prompt message');
    await user.type(textarea, 'Test untrusted output');
    await user.click(screen.getByRole('button', { name: /Send/i }));

    expect(await screen.findByText(/<script>window\.__xss=2<\/script>/)).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(window.__xss).toBeUndefined();
  });
});
