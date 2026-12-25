import { useEffect, useState } from 'react';
import { AlertTriangle, Eye, KeyRound, Loader2, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Drawer } from '../../components/ui/Drawer';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import { useAuth } from '../../context/AuthContext';
import {
  getVaultSessionEntries,
  listAdminAudit,
  listVaultSessions,
  purgeVaultSession,
  revealVaultSession,
} from '../../lib/api';
import { getEntityColor } from '../../lib/entityColors';
import { formatNumber, formatTimestamp } from '../../lib/format';

function formatRemaining(ms) {
  if (typeof ms !== 'number' || ms <= 0) return 'Expired';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

export function AdminVaultPage() {
  const { demoMode, meta } = useAuth();
  const [sessions, setSessions] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  // Selected session detail drawer state
  const [selectedSession, setSelectedSession] = useState(null);
  const [entries, setEntries] = useState([]);
  const [accessLog, setAccessLog] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  // Reveal state (cleared on close or demoMode off)
  const [revealConfirmOpen, setRevealConfirmOpen] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState(null);
  const [revealedMap, setRevealedMap] = useState(null);
  const [unblurredSet, setUnblurredSet] = useState(() => new Set());

  // Purge state
  const [purgeConfirmOpen, setPurgeConfirmOpen] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeError, setPurgeError] = useState(null);

  const serverAllowsReveal = meta?.features?.vaultAdminRevealEnabled !== false;

  useEffect(() => {
    let active = true;
    listVaultSessions({ limit: 50 })
      .then((res) => {
        if (!active) return;
        setSessions(res.items || []);
        setNextCursor(res.nextCursor || null);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load vault sessions.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleRefresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await listVaultSessions({ limit: 50 });
      setSessions(res.items || []);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err?.message || 'Failed to refresh vault sessions.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await listVaultSessions({ limit: 50, cursor: nextCursor });
      setSessions((prev) => [...prev, ...(res.items || [])]);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err?.message || 'Failed to load more vault sessions.');
    } finally {
      setLoadingMore(false);
    }
  }

  function closeDrawer() {
    setSelectedSession(null);
    setEntries([]);
    setAccessLog([]);
    setDetailError(null);
    setRevealedMap(null);
    setRevealError(null);
    setUnblurredSet(new Set());
  }

  async function openSessionDetail(session) {
    setSelectedSession(session);
    setDetailLoading(true);
    setDetailError(null);
    setRevealedMap(null);
    setRevealError(null);
    setUnblurredSet(new Set());
    try {
      const [entriesRes, auditRes] = await Promise.all([
        getVaultSessionEntries(session.sessionId),
        listAdminAudit({ sessionId: session.sessionId, limit: 50 }),
      ]);
      setEntries(entriesRes.entries || []);
      setAccessLog(auditRes.items || []);
    } catch (err) {
      setDetailError(err?.message || 'Failed to load session vault details.');
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleConfirmReveal() {
    if (!selectedSession || revealing) return;
    setRevealing(true);
    setRevealError(null);
    try {
      const res = await revealVaultSession(selectedSession.sessionId);
      const map = {};
      for (const item of res.entries || []) {
        map[item.placeholder] = item.value;
      }
      setRevealedMap(map);
      setUnblurredSet(new Set());
      setRevealConfirmOpen(false);
      // Refresh session access log so the new vault.reveal entry appears
      listAdminAudit({ sessionId: selectedSession.sessionId, limit: 50 })
        .then((auditRes) => setAccessLog(auditRes.items || []))
        .catch(() => {});
    } catch (err) {
      setRevealError(err?.message || 'Could not reveal vault values.');
      setRevealConfirmOpen(false);
    } finally {
      setRevealing(false);
    }
  }

  async function handleConfirmPurge() {
    if (!selectedSession || purging) return;
    setPurging(true);
    setPurgeError(null);
    try {
      await purgeVaultSession(selectedSession.sessionId);
      setSessions((prev) => prev.filter((s) => s.sessionId !== selectedSession.sessionId));
      setPurgeConfirmOpen(false);
      closeDrawer();
    } catch (err) {
      setPurgeError(err?.message || 'Could not purge vault session.');
    } finally {
      setPurging(false);
    }
  }

  const effectiveRevealedMap = demoMode ? revealedMap : null;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Vault"
        description="Inspect active encrypted masking sessions, review access logs, and purge expired or sensitive session mappings."
        actions={
          <Button variant="secondary" size="md" onClick={handleRefresh} disabled={loading}>
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </Button>
        }
      />

      <div className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-600">
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <div>
          <p className="font-medium text-slate-800">Encrypted per-session placeholder vault</p>
          <p className="mt-0.5">
            Detected sensitive values are encrypted with AES-256-GCM (random IV and session-bound
            AAD) and automatically expire via MongoDB TTL (default 24 hours). Values are never
            returned by list endpoints.
          </p>
        </div>
      </div>

      {error ? (
        <ErrorNotice
          title="Could not load vault sessions"
          message={error}
          actionHint="Check that MongoDB and the backend are running and click Refresh."
        />
      ) : null}

      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Session</th>
              <th className="px-3 py-2 font-medium">Owner</th>
              <th className="px-3 py-2 text-right font-medium">Entries</th>
              <th className="px-3 py-2 font-medium">Entity types</th>
              <th className="px-3 py-2 font-medium">Expires in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx} aria-busy="true">
                  <td colSpan={5} className="px-3 py-2.5">
                    <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : sessions.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4">
                  <EmptyState
                    icon={KeyRound}
                    title="No active vault sessions"
                    description="Vault entries appear here once a chat request masks sensitive entities."
                  />
                </td>
              </tr>
            ) : (
              sessions.map((s) => (
                <tr
                  key={s.sessionId}
                  onClick={() => openSessionDetail(s)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-800">
                    {s.sessionId}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900">
                    {s.ownerName}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                    {formatNumber(s.entryCount)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(s.countsByType || {}).map(([type, count]) => {
                        const c = getEntityColor(type);
                        return (
                          <span
                            key={type}
                            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px]"
                            style={{
                              backgroundColor: c.bg,
                              borderColor: c.border,
                              color: c.text,
                            }}
                          >
                            {type}: {count}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono tabular-nums text-slate-600">
                    {formatRemaining(s.remainingMs)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {nextCursor ? (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={handleLoadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}

      <Drawer
        open={Boolean(selectedSession)}
        onClose={closeDrawer}
        title="Vault session details"
        description={
          selectedSession
            ? `${selectedSession.sessionId} · Owner: ${selectedSession.ownerName}`
            : ''
        }
      >
        {selectedSession ? (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline">
                  Expires in {formatRemaining(selectedSession.remainingMs)}
                </Badge>
                <Badge variant="neutral">{formatNumber(entries.length)} entries</Badge>
              </div>
              <div className="flex items-center gap-2">
                {demoMode && serverAllowsReveal ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setRevealError(null);
                      setRevealConfirmOpen(true);
                    }}
                    disabled={revealing || entries.length === 0}
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reveal values</span>
                  </Button>
                ) : null}
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setPurgeError(null);
                    setPurgeConfirmOpen(true);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Purge session</span>
                </Button>
              </div>
            </div>

            {effectiveRevealedMap ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                <span>
                  Demo mode reveal active: values are blurred until clicked and hidden when you
                  leave this panel.
                </span>
              </div>
            ) : null}

            {revealError ? (
              <ErrorNotice
                title="Vault reveal blocked"
                message={revealError}
                actionHint="Check VAULT_ADMIN_REVEAL_ENABLED on the backend if this is unexpected."
              />
            ) : null}

            {detailError ? (
              <ErrorNotice title="Could not load session details" message={detailError} />
            ) : detailLoading ? (
              <div className="space-y-2" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-8 animate-pulse rounded bg-slate-100" />
                ))}
              </div>
            ) : (
              <>
                <section aria-label="Vault entries">
                  <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Vault entries
                  </h3>
                  {entries.length === 0 ? (
                    <EmptyState
                      title="No live entries"
                      description="This session has no unexpired vault entries."
                    />
                  ) : (
                    <div className="overflow-x-auto rounded-md border border-slate-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-1.5 font-medium">Placeholder</th>
                            <th className="px-2.5 py-1.5 font-medium">Type</th>
                            <th className="px-2.5 py-1.5 font-medium">Origins</th>
                            <th className="px-2.5 py-1.5 font-medium">Expires</th>
                            {effectiveRevealedMap ? (
                              <th className="px-2.5 py-1.5 font-medium">Value (Demo)</th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {entries.map((entry) => {
                            const unblurred = unblurredSet.has(entry.placeholder);
                            const revealedVal = effectiveRevealedMap?.[entry.placeholder];
                            return (
                              <tr key={entry.placeholder}>
                                <td className="px-2.5 py-1.5 font-mono font-medium text-slate-900">
                                  {entry.placeholder}
                                </td>
                                <td className="px-2.5 py-1.5 font-mono text-slate-700">
                                  {entry.type}
                                </td>
                                <td className="px-2.5 py-1.5">
                                  <div className="flex flex-wrap gap-1">
                                    {(entry.origins || []).map((orig) => (
                                      <Badge key={orig} variant="outline">
                                        {orig}
                                      </Badge>
                                    ))}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-slate-500">
                                  {formatTimestamp(entry.expiresAt)}
                                </td>
                                {effectiveRevealedMap ? (
                                  <td className="px-2.5 py-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setUnblurredSet((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(entry.placeholder)) {
                                            next.delete(entry.placeholder);
                                          } else {
                                            next.add(entry.placeholder);
                                          }
                                          return next;
                                        });
                                      }}
                                      title="Click to toggle blur"
                                      className={`rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-xs text-amber-950 ${
                                        unblurred ? '' : 'blur-xs select-none'
                                      }`}
                                    >
                                      {revealedVal ?? '—'}
                                    </button>
                                  </td>
                                ) : null}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section aria-label="Session access log">
                  <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Session access log
                  </h3>
                  {accessLog.length === 0 ? (
                    <EmptyState
                      title="No audit entries for this session"
                      description="Audit events recorded for this session will appear here."
                    />
                  ) : (
                    <div className="overflow-x-auto rounded-md border border-slate-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-1.5 font-medium">Time</th>
                            <th className="px-2.5 py-1.5 font-medium">Actor</th>
                            <th className="px-2.5 py-1.5 font-medium">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {accessLog.map((log) => (
                            <tr key={log.id}>
                              <td className="whitespace-nowrap px-2.5 py-1.5 font-mono text-slate-500">
                                {formatTimestamp(log.at)}
                              </td>
                              <td className="px-2.5 py-1.5 text-slate-800">{log.actor?.name}</td>
                              <td className="px-2.5 py-1.5 font-mono text-slate-900">
                                {log.action}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* Reveal confirm dialog */}
      <Dialog
        open={revealConfirmOpen}
        onClose={() => !revealing && setRevealConfirmOpen(false)}
        locked={revealing}
        title="Reveal vault values"
        description={selectedSession?.sessionId}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setRevealConfirmOpen(false)}
              disabled={revealing}
            >
              Cancel
            </Button>
            <Button onClick={handleConfirmReveal} disabled={revealing}>
              {revealing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              <span>{revealing ? 'Decrypting…' : 'Confirm reveal'}</span>
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-slate-700">
          Decrypting this session&apos;s vault entries writes a{' '}
          <span className="font-mono">vault.reveal</span> audit entry listing the placeholders
          accessed. Values remain blurred until clicked and are cleared when you close this panel.
        </p>
      </Dialog>

      {/* Purge confirm dialog */}
      <Dialog
        open={purgeConfirmOpen}
        onClose={() => !purging && setPurgeConfirmOpen(false)}
        locked={purging}
        title="Purge vault session"
        description={selectedSession?.sessionId}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setPurgeConfirmOpen(false)}
              disabled={purging}
            >
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirmPurge} disabled={purging}>
              {purging ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              <span>{purging ? 'Purging…' : 'Purge entries'}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13px] text-slate-700">
          {purgeError ? <ErrorNotice title="Purge failed" message={purgeError} /> : null}
          <p>
            Delete all encrypted vault entries for session{' '}
            <span className="font-mono text-xs">{selectedSession?.sessionId}</span>?
          </p>
          <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Stored pipeline traces keep their placeholders, but they can no longer be revealed or
            de-masked. A <span className="font-mono">vault.purge</span> audit entry is written.
          </p>
        </div>
      </Dialog>
    </div>
  );
}
