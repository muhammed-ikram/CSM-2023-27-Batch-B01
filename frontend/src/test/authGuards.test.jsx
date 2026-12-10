import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, ProtectedRoute, RoleGuard } from '../context/AuthContext';
import { TOKEN_STORAGE_KEY, clearStoredToken, setStoredToken } from '../lib/api';

function renderWithRoutes(initialPath) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<div>Login Screen</div>} />
          <Route
            path="/chat"
            element={
              <ProtectedRoute>
                <div>Chat Screen</div>
              </ProtectedRoute>
            }
          />
          <Route
            path="/status"
            element={
              <ProtectedRoute>
                <RoleGuard allowedRoles={['admin']}>
                  <div>Admin Status Screen</div>
                </RoleGuard>
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('Auth guards and sessionStorage usage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearStoredToken();
  });

  it('redirects unauthenticated users to /login', async () => {
    renderWithRoutes('/chat');
    expect(await screen.findByText('Login Screen')).toBeInTheDocument();
  });

  it('allows authenticated employee into /chat but blocks /status via RoleGuard', async () => {
    setStoredToken('valid-emp-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/api/auth/me')) {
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
      return Promise.resolve(
        new Response(JSON.stringify({ llmMode: 'mock', embedding: {}, tiers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });

    renderWithRoutes('/status');
    // Non-admin redirected from /status to /chat
    await waitFor(() => {
      expect(screen.getByText('Chat Screen')).toBeInTheDocument();
    });
    expect(window.sessionStorage.getItem(TOKEN_STORAGE_KEY)).toBe('valid-emp-token');
  });

  it('allows admin into /status via RoleGuard', async () => {
    setStoredToken('valid-admin-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).endsWith('/api/auth/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: 'u-admin',
                name: 'Ananya Iyer',
                email: 'admin@nimbus.example',
                role: 'admin',
                department: 'all',
              },
              clearance: 2,
              scope: { maxClassification: 2, departments: null },
              readableClassifications: ['Public', 'Internal', 'Confidential'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ llmMode: 'mock', embedding: {}, tiers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });

    renderWithRoutes('/status');
    expect(await screen.findByText('Admin Status Screen')).toBeInTheDocument();
  });
});
