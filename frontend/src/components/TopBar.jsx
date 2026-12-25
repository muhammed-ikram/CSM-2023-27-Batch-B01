import { AlertTriangle, LogOut, Shield } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/utils';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';

export function TopBar() {
  const { user, clearanceName, meta, demoMode, setDemoMode, logout } = useAuth();
  const isAdmin = user?.role === 'admin';
  const llmMode = meta?.llmMode;

  const navItems = [
    { to: '/chat', label: 'Chat' },
    { to: '/history', label: 'My history' },
    ...(isAdmin
      ? [
          { to: '/admin', label: 'Admin' },
          { to: '/status', label: 'Status' },
        ]
      : []),
  ];

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
        <div className="flex items-center gap-5">
          <NavLink
            to="/chat"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-slate-900"
          >
            <Shield className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span>Sentinel</span>
          </NavLink>

          <nav className="flex items-center gap-1" aria-label="Main navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'rounded-md px-2.5 py-1 text-[13px] font-medium transition-colors',
                    isActive
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {llmMode ? (
            <Badge variant={llmMode === 'live' ? 'success' : 'warning'}>
              {llmMode === 'live' ? 'Live' : 'Mock'}
            </Badge>
          ) : null}

          {isAdmin ? (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => setDemoMode(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              <span>Demo mode</span>
            </label>
          ) : null}

          {user ? (
            <div className="flex flex-wrap items-center gap-1.5 border-l border-slate-200 pl-2.5 text-xs">
              <span className="font-medium text-slate-900">{user.name}</span>
              <Badge variant="accent" className="capitalize">
                {user.role}
              </Badge>
              <Badge variant="neutral">{user.department}</Badge>
              <Badge variant="outline">{clearanceName}</Badge>
            </div>
          ) : null}

          <Button variant="ghost" size="sm" onClick={logout} aria-label="Log out">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Log out</span>
          </Button>
        </div>
      </div>

      {isAdmin && demoMode ? (
        <div
          role="status"
          className="flex items-center gap-2 border-t border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>Demo mode: original values are visible</span>
        </div>
      ) : null}
    </header>
  );
}
