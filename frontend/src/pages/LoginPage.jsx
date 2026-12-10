import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Loader2, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorNotice } from '../components/ui/ErrorNotice';

/**
 * Seeded demo account emails (email only — never store or ship any password).
 * Shown only when VITE_DEMO_MODE=true.
 */
const DEMO_ACCOUNTS = Object.freeze([
  { label: 'Eng Intern', email: 'intern.eng@nimbus.example', role: 'intern' },
  { label: 'Eng Employee', email: 'employee.eng@nimbus.example', role: 'employee' },
  { label: 'Eng Manager', email: 'manager.eng@nimbus.example', role: 'manager' },
  { label: 'HR Employee', email: 'employee.hr@nimbus.example', role: 'employee' },
  { label: 'HR Manager', email: 'manager.hr@nimbus.example', role: 'manager' },
  { label: 'Finance Manager', email: 'manager.fin@nimbus.example', role: 'manager' },
  { label: 'Admin', email: 'admin@nimbus.example', role: 'admin' },
]);

export function LoginPage() {
  const { login, isAuthenticated, authNotice, clearAuthNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const showDemoAccounts = import.meta.env.VITE_DEMO_MODE === 'true';

  if (isAuthenticated) {
    const dest = location.state?.from || '/chat';
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    clearAuthNotice();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: trimmedEmail, password });
      const dest = location.state?.from || '/chat';
      navigate(dest, { replace: true });
    } catch (err) {
      setError(err?.message || 'Sign in failed. Check your credentials and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-sm space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-blue-600" aria-hidden="true" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Sentinel</h1>
            <p className="text-xs text-slate-500">Enterprise Secure AI Gateway</p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>
              Use your Nimbus Tech Solutions account to access the gateway.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {authNotice ? (
              <ErrorNotice title="Session ended" message={authNotice} />
            ) : null}

            {error ? (
              <ErrorNotice
                title="Unable to sign in"
                message={error}
                actionHint="Verify your email and password, then try again."
              />
            ) : null}

            <form onSubmit={handleSubmit} className="space-y-3" noValidate>
              <div className="space-y-1">
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@nimbus.example"
                  disabled={submitting}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Signing in…
                  </>
                ) : (
                  'Sign in'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {showDemoAccounts ? (
          <Card>
            <CardHeader className="py-2.5">
              <CardTitle className="text-xs font-semibold text-slate-700">
                Demo accounts
              </CardTitle>
              <CardDescription>
                Select an account to fill the email field. Enter the seeded password manually.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3">
              <div className="flex flex-wrap gap-1.5">
                {DEMO_ACCOUNTS.map((acct) => (
                  <button
                    key={acct.email}
                    type="button"
                    onClick={() => {
                      setEmail(acct.email);
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    <span>{acct.label}</span>
                    <Badge variant="outline" className="px-1 py-0 text-[11px] capitalize">
                      {acct.role}
                    </Badge>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
