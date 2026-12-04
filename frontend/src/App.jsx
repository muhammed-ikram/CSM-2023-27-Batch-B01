import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { StatusPage } from './pages/StatusPage';

const queryClient = new QueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Navigate to="/status" replace />} />
            <Route
              path="/login"
              element={
                <PlaceholderPage
                  title="Login"
                  description="Role-based authentication for Intern, Employee, Manager, and Admin."
                  phase="Phase 3 / Phase 7a"
                />
              }
            />
            <Route
              path="/chat"
              element={
                <PlaceholderPage
                  title="Chat & Pipeline Inspector"
                  description="Send prompts with attachments and inspect all 12 pipeline stages live over SSE."
                  phase="Phase 7"
                />
              }
            />
            <Route
              path="/compare"
              element={
                <PlaceholderPage
                  title="Compare Roles"
                  description="Run one prompt across Intern, Employee, Manager, and Admin side by side."
                  phase="Phase 9"
                />
              }
            />
            <Route
              path="/dashboard"
              element={
                <PlaceholderPage
                  title="Dashboard"
                  description="Tier usage, cost savings against always-large, latency, escalations, and blocks."
                  phase="Phase 9"
                />
              }
            />
            <Route
              path="/playground"
              element={
                <PlaceholderPage
                  title="Detection Playground"
                  description="Test entity detection and masking instantly with no LLM call."
                  phase="Phase 9"
                />
              }
            />
            <Route
              path="/admin"
              element={
                <PlaceholderPage
                  title="Admin Console"
                  description="Manage documents, company dictionary, policy grid, vault, audit log, and red-team runs."
                  phase="Phase 8"
                />
              }
            />
            <Route
              path="/history"
              element={
                <PlaceholderPage
                  title="My History"
                  description="View and replay your past requests and pipeline traces."
                  phase="Phase 8b"
                />
              }
            />
            <Route path="/status" element={<StatusPage />} />
            <Route path="*" element={<Navigate to="/status" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
