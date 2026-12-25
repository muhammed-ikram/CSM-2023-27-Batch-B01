import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from './components/admin/AdminLayout';
import { AppShell } from './components/AppShell';
import { AuthProvider, ProtectedRoute, RoleGuard } from './context/AuthContext';
import { AdminDictionaryPage } from './pages/admin/AdminDictionaryPage';
import { AdminDocumentsPage } from './pages/admin/AdminDocumentsPage';
import { AdminPolicyPage } from './pages/admin/AdminPolicyPage';
import { ChatPage } from './pages/ChatPage';
import { LoginPage } from './pages/LoginPage';
import { ReplayPage } from './pages/ReplayPage';
import { StatusPage } from './pages/StatusPage';

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              element={
                <ProtectedRoute>
                  <AppShell />
                </ProtectedRoute>
              }
            >
              <Route path="/" element={<Navigate to="/chat" replace />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/chat/trace/:traceId" element={<ReplayPage />} />
              <Route
                path="/admin"
                element={
                  <RoleGuard allowedRoles={['admin']}>
                    <AdminLayout />
                  </RoleGuard>
                }
              >
                <Route index element={<Navigate to="/admin/documents" replace />} />
                <Route path="documents" element={<AdminDocumentsPage />} />
                <Route path="dictionary" element={<AdminDictionaryPage />} />
                <Route path="policy" element={<AdminPolicyPage />} />
              </Route>
              <Route
                path="/status"
                element={
                  <RoleGuard allowedRoles={['admin']}>
                    <StatusPage />
                  </RoleGuard>
                }
              />
            </Route>
            <Route path="*" element={<Navigate to="/chat" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
