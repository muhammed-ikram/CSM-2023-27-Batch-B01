import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  clearStoredToken,
  getStoredToken,
  login as apiLogin,
  me as apiMe,
  meta as apiMeta,
  setStoredToken,
  setUnauthorizedHandler,
} from '../lib/api';
import { formatClearanceName } from '../lib/format';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [clearance, setClearance] = useState(null);
  const [scope, setScope] = useState(null);
  const [readableClassifications, setReadableClassifications] = useState([]);
  const [meta, setMeta] = useState(null);
  const [demoMode, setDemoModeState] = useState(false);
  const [status, setStatus] = useState('loading'); // 'loading' | 'authenticated' | 'unauthenticated'
  const [authNotice, setAuthNotice] = useState(null);

  const resetAuthState = useCallback((notice = null) => {
    clearStoredToken();
    setUser(null);
    setClearance(null);
    setScope(null);
    setReadableClassifications([]);
    setMeta(null);
    setDemoModeState(false);
    setStatus('unauthenticated');
    setAuthNotice(notice);
  }, []);

  const hydrateSession = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setStatus('unauthenticated');
      return false;
    }

    try {
      const [meData, metaData] = await Promise.all([
        apiMe(),
        apiMeta().catch(() => null),
      ]);
      setUser(meData.user);
      setClearance(meData.clearance);
      setScope(meData.scope);
      setReadableClassifications(meData.readableClassifications || []);
      setMeta(metaData);
      setStatus('authenticated');
      setAuthNotice(null);
      return true;
    } catch {
      // 401 is handled by unauthorizedHandler; other errors fall back to unauthenticated
      setStatus('unauthenticated');
      return false;
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      resetAuthState(reason || 'Your session has expired. Please sign in again.');
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [resetAuthState]);

  useEffect(() => {
    let active = true;
    const token = getStoredToken();
    if (!token) {
      Promise.resolve().then(() => {
        if (active) setStatus('unauthenticated');
      });
      return () => {
        active = false;
      };
    }

    Promise.all([apiMe(), apiMeta().catch(() => null)])
      .then(([meData, metaData]) => {
        if (!active) return;
        setUser(meData.user);
        setClearance(meData.clearance);
        setScope(meData.scope);
        setReadableClassifications(meData.readableClassifications || []);
        setMeta(metaData);
        setStatus('authenticated');
        setAuthNotice(null);
      })
      .catch(() => {
        if (!active) return;
        setStatus('unauthenticated');
      });

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(
    async ({ email, password }) => {
      setAuthNotice(null);
      const data = await apiLogin({ email, password });
      setStoredToken(data.token);
      setUser(data.user);
      const ok = await hydrateSession();
      if (!ok) {
        clearStoredToken();
        throw new Error('Could not load user profile after login.');
      }
      return data.user;
    },
    [hydrateSession]
  );

  const logout = useCallback(() => {
    resetAuthState(null);
  }, [resetAuthState]);

  const setDemoMode = useCallback(
    (next) => {
      if (user?.role !== 'admin') {
        setDemoModeState(false);
        return;
      }
      setDemoModeState(Boolean(next));
    },
    [user?.role]
  );

  const clearAuthNotice = useCallback(() => {
    setAuthNotice(null);
  }, []);

  const clearanceName = useMemo(
    () => formatClearanceName(clearance, readableClassifications),
    [clearance, readableClassifications]
  );

  const value = useMemo(
    () => ({
      user,
      clearance,
      clearanceName,
      scope,
      readableClassifications,
      meta,
      demoMode: user?.role === 'admin' ? demoMode : false,
      setDemoMode,
      status,
      isAuthenticated: status === 'authenticated' && Boolean(user),
      isLoading: status === 'loading',
      authNotice,
      clearAuthNotice,
      login,
      logout,
    }),
    [
      user,
      clearance,
      clearanceName,
      scope,
      readableClassifications,
      meta,
      demoMode,
      setDemoMode,
      status,
      authNotice,
      clearAuthNotice,
      login,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}

export function ProtectedRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Verifying session…
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  return children;
}

export function RoleGuard({ allowedRoles, children, fallback = null }) {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return null;
  }

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" replace />;
  }

  const allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  if (!allowed.includes(user.role)) {
    return fallback !== null ? fallback : <Navigate to="/chat" replace />;
  }

  return children;
}
