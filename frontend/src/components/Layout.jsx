import { NavLink, Outlet } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { Badge } from './ui/Badge';

const NAV_ITEMS = [
  { to: '/chat', label: 'Chat' },
  { to: '/compare', label: 'Compare' },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/playground', label: 'Playground' },
  { to: '/admin', label: 'Admin' },
  { to: '/history', label: 'History' },
  { to: '/status', label: 'Status' },
  { to: '/login', label: 'Login' },
];

export function Layout() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Shield className="h-6 w-6 text-slate-900" />
            <span className="text-lg font-semibold tracking-tight">Sentinel</span>
            <Badge variant="info">Phase 0 Scaffold</Badge>
          </div>

          <nav className="flex flex-wrap items-center gap-1">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Badge variant="default">Role: Guest</Badge>
            <Badge variant="warning">Mock Mode</Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
