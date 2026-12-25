import {
  BookText,
  FileText,
  KeyRound,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { cn } from '../../lib/utils';

const ADMIN_NAV_ITEMS = [
  { to: '/admin/documents', label: 'Documents', icon: FileText },
  { to: '/admin/dictionary', label: 'Dictionary', icon: BookText },
  { to: '/admin/policy', label: 'Policy', icon: SlidersHorizontal },
  { to: '/admin/vault', label: 'Vault', icon: KeyRound },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText },
  { to: '/admin/redteam', label: 'Red-team', icon: ShieldAlert },
];

export function AdminLayout() {
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside
        aria-label="Admin navigation"
        className="w-full shrink-0 border-b border-slate-200 bg-white md:w-52 md:border-r md:border-b-0"
      >
        <div className="px-3 py-3">
          <p className="px-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Administration
          </p>
          <nav className="mt-2 flex gap-1 md:flex-col">
            {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                    isActive
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </aside>

      <div className="min-w-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
