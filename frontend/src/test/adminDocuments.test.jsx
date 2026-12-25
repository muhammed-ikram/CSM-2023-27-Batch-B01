import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminLayout } from '../components/admin/AdminLayout';
import { ChangeAccessDialog } from '../components/admin/ChangeAccessDialog';
import { AuthProvider, RoleGuard } from '../context/AuthContext';
import { setStoredToken, clearStoredToken } from '../lib/api';
import { AdminDocumentsPage } from '../pages/admin/AdminDocumentsPage';

const MOCK_POLICY = {
  version: 1,
  classificationLevels: [
    { level: 0, name: 'Public' },
    { level: 1, name: 'Internal' },
    { level: 2, name: 'Confidential' },
  ],
  roles: {
    intern: { clearance: 0, departmentScope: 'own_plus_all' },
    employee: { clearance: 1, departmentScope: 'own_plus_all' },
    manager: { clearance: 2, departmentScope: 'own_plus_all' },
    admin: { clearance: 2, departmentScope: 'all' },
  },
};

afterEach(() => {
  clearStoredToken();
  vi.restoreAllMocks();
});

describe('Admin role guard', () => {
  it('blocks non-admin roles from /admin and redirects to /chat', async () => {
    setStoredToken('fake-intern-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: { id: 'u-1', name: 'Asha Intern', role: 'intern', department: 'Engineering' },
              clearance: 0,
              scope: { maxClassification: 0, departments: ['Engineering', 'all'] },
              readableClassifications: ['Public'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ llmMode: 'mock', limits: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });

    render(
      <MemoryRouter initialEntries={['/admin/documents']}>
        <AuthProvider>
          <Routes>
            <Route path="/chat" element={<div>Chat Screen</div>} />
            <Route
              path="/admin"
              element={
                <RoleGuard allowedRoles={['admin']}>
                  <AdminLayout />
                </RoleGuard>
              }
            >
              <Route path="documents" element={<div>Admin Documents Secret</div>} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Chat Screen')).toBeInTheDocument();
    expect(screen.queryByText('Admin Documents Secret')).not.toBeInTheDocument();
  });
});

describe('AdminDocumentsPage plain-text filename rendering', () => {
  it('renders a filename containing HTML/script tags as literal plain text', async () => {
    setStoredToken('fake-admin-token');
    const maliciousFilename = '<img src=x onerror=alert(1)><script>window.__xss=1</script>.pdf';

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: { id: 'u-admin', name: 'Admin User', role: 'admin', department: 'Engineering' },
              clearance: 2,
              scope: { maxClassification: 2, departments: null },
              readableClassifications: ['Public', 'Internal', 'Confidential'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (target.includes('/api/meta')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              llmMode: 'mock',
              limits: { maxUploadMb: 15, allowedExtensions: ['pdf', 'docx'] },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (target.includes('/api/admin/documents')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              documents: [
                {
                  docId: 'doc-xss-1',
                  title: '<b>Untrusted Title</b>',
                  filename: maliciousFilename,
                  department: 'HR',
                  classification_level: 1,
                  status: 'ready',
                  chunkCount: 2,
                  pageCount: 1,
                  sizeBytes: 2048,
                  createdAt: '2026-12-20T10:00:00.000Z',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (target.includes('/api/admin/policy')) {
        return Promise.resolve(
          new Response(JSON.stringify({ policy: MOCK_POLICY }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    const { container } = render(
      <MemoryRouter>
        <AuthProvider>
          <AdminDocumentsPage />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(maliciousFilename)).toBeInTheDocument();
    expect(screen.getByText('<b>Untrusted Title</b>')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
  });
});

describe('ChangeAccessDialog PATCH payload', () => {
  it('sends PATCH /api/admin/documents/:docId with { department, classification }', async () => {
    setStoredToken('fake-admin-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          document: {
            docId: 'doc-42',
            title: 'Salary Bands 2026',
            department: 'all',
            classification_level: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const onUpdated = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <ChangeAccessDialog
        open
        document={{
          docId: 'doc-42',
          title: 'Salary Bands 2026',
          department: 'HR',
          classification_level: 2,
        }}
        policy={MOCK_POLICY}
        onUpdated={onUpdated}
        onClose={onClose}
      />
    );

    await user.selectOptions(screen.getByLabelText('Department'), 'all');
    await user.selectOptions(screen.getByLabelText('Classification'), '0');
    await user.click(screen.getByRole('button', { name: /Confirm access change/i }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/admin/documents/doc-42');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ department: 'all', classification: 0 });
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
