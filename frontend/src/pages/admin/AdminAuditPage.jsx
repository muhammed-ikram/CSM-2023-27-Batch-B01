import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, RefreshCw, ScrollText } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import { useAuth } from '../../context/AuthContext';
import {
  getAdminAuditSummary,
  listAdminAudit,
  listAdminUsers,
  recordAdminAuditOpened,
} from '../../lib/api';
import {
  buildAuditSearchParams,
  filtersToApiQuery,
  parseAuditFilters,
} from '../../lib/auditFilters';
import { downloadAuthenticatedBlob } from '../../lib/downloadHelper';
import { formatCost, formatNumber, formatTimestamp } from '../../lib/format';

const KNOWN_ACTIONS = [
  'chat.request',
  'auth.login',
  'auth.login_failed',
  'policy.update',
  'document.upload',
  'document.update',
  'document.delete',
  'trace.view',
  'audit.view',
  'audit.export',
  'vault.reveal',
  'vault.purge',
  'redteam.run',
];

function outcomeVariant(outcome) {
  if (outcome === 'ok') return 'success';
  if (outcome === 'aborted') return 'warning';
  if (outcome === 'error') return 'danger';
  return 'neutral';
}

export function AdminAuditPage() {
  const { meta } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => parseAuditFilters(searchParams), [searchParams]);

  const [users, setUsers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(null);
  const [exportNotice, setExportNotice] = useState(null);
  const [selectedEntry, setSelectedEntry] = useState(null);

  const openedRecordedRef = useRef(false);
  const exportMaxRows = meta?.limits?.exportMaxRows ?? 5000;

  // Record audit.view once on mount
  useEffect(() => {
    if (openedRecordedRef.current) return;
    openedRecordedRef.current = true;
    recordAdminAuditOpened().catch(() => {});
  }, []);

  // Load user dropdown once
  useEffect(() => {
    let active = true;
    listAdminUsers()
      .then((res) => {
        if (active) setUsers(res.users || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const updateFilters = useCallback(
    (patch) => {
      const next = { ...filters, ...patch };
      setSearchParams(buildAuditSearchParams(next));
    },
    [filters, setSearchParams]
  );

  // Load audit entries + summary whenever URL filters change
  useEffect(() => {
    let active = true;
    const apiQuery = filtersToApiQuery(filters);
    Promise.all([
      listAdminAudit({ ...apiQuery, limit: 50 }),
      getAdminAuditSummary({ from: apiQuery.from, to: apiQuery.to }),
    ])
      .then(([auditRes, summaryRes]) => {
        if (!active) return;
        setItems(auditRes.items || []);
        setNextCursor(auditRes.nextCursor || null);
        setSummary(summaryRes.summary || null);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load audit log.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  async function handleRefresh() {
    setLoading(true);
    setError(null);
    const apiQuery = filtersToApiQuery(filters);
    try {
      const [auditRes, summaryRes] = await Promise.all([
        listAdminAudit({ ...apiQuery, limit: 50 }),
        getAdminAuditSummary({ from: apiQuery.from, to: apiQuery.to }),
      ]);
      setItems(auditRes.items || []);
      setNextCursor(auditRes.nextCursor || null);
      setSummary(summaryRes.summary || null);
    } catch (err) {
      setError(err?.message || 'Failed to refresh audit log.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const apiQuery = filtersToApiQuery(filters);
      const res = await listAdminAudit({ ...apiQuery, limit: 50, cursor: nextCursor });
      setItems((prev) => [...prev, ...(res.items || [])]);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err?.message || 'Failed to load more audit entries.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleExport(format) {
    if (exporting) return;
    setExporting(format);
    setExportNotice(null);
    setError(null);
    try {
      const apiQuery = filtersToApiQuery(filters);
      const params = new URLSearchParams({ format });
      for (const [k, v] of Object.entries(apiQuery)) {
        if (v !== undefined && v !== null && v !== '') {
          params.set(k, String(v));
        }
      }
      const res = await downloadAuthenticatedBlob({
        path: `/api/admin/audit/export?${params.toString()}`,
        fallbackFilename: `sentinel-audit.${format}`,
      });
      setExportNotice(
        res.truncated
          ? `Downloaded ${res.filename} (capped at ${formatNumber(exportMaxRows)} rows).`
          : `Downloaded ${res.filename}.`
      );
    } catch (err) {
      setError(err?.message || 'Audit export failed.');
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Audit log"
        description="Append-only record of pipeline requests, policy updates, document actions, and vault access."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => handleExport('csv')}
              disabled={Boolean(exporting)}
              title={`Export filtered entries as CSV (capped at ${formatNumber(exportMaxRows)} rows)`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exporting === 'csv' ? 'Exporting…' : 'Export CSV'}</span>
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => handleExport('json')}
              disabled={Boolean(exporting)}
              title={`Export filtered entries as JSON (capped at ${formatNumber(exportMaxRows)} rows)`}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{exporting === 'json' ? 'Exporting…' : 'Export JSON'}</span>
            </Button>
            <Button variant="secondary" size="md" onClick={handleRefresh} disabled={loading}>
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {/* Summary strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {[
          { label: 'Requests', value: summary?.requests },
          { label: 'With sensitive data', value: summary?.requestsWithSensitive },
          { label: 'Entities masked', value: summary?.entitiesMasked },
          { label: 'Chunks blocked', value: summary?.chunksBlocked },
          { label: 'Escalations', value: summary?.escalations },
          { label: 'Failed / aborted', value: summary?.failedOrAborted },
          { label: 'Distinct users', value: summary?.distinctUsers },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-md border border-slate-200 bg-white px-3 py-2"
          >
            <div className="text-[11px] text-slate-500">{stat.label}</div>
            <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-slate-900">
              {loading && !summary ? '…' : formatNumber(stat.value ?? 0)}
            </div>
          </div>
        ))}
      </div>

      {/* Filter bar */}
      <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'today', label: 'Today' },
            { id: '7d', label: '7 days' },
            { id: '30d', label: '30 days' },
            { id: 'all', label: 'All time' },
          ].map((preset) => (
            <Button
              key={preset.id}
              size="sm"
              variant={filters.range === preset.id ? 'primary' : 'secondary'}
              onClick={() => {
                setLoading(true);
                updateFilters({ range: preset.id, from: '', to: '' });
              }}
            >
              {preset.label}
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <select
            aria-label="Filter by actor"
            value={filters.actor}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ actor: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All users</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by role"
            value={filters.role}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ role: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All roles</option>
            <option value="intern">Intern</option>
            <option value="employee">Employee</option>
            <option value="manager">Manager</option>
            <option value="admin">Admin</option>
          </select>

          <select
            aria-label="Filter by action"
            value={filters.action}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ action: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All actions</option>
            {KNOWN_ACTIONS.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by tier"
            value={filters.tier}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ tier: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All tiers</option>
            <option value="small">Small</option>
            <option value="medium">Medium</option>
            <option value="large">Large</option>
          </select>

          <select
            aria-label="Filter by outcome"
            value={filters.outcome}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ outcome: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All outcomes</option>
            <option value="ok">OK</option>
            <option value="error">Error</option>
            <option value="aborted">Aborted</option>
          </select>

          <select
            aria-label="Filter by source"
            value={filters.source}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ source: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"
          >
            <option value="">All sources</option>
            <option value="chat">Chat</option>
            <option value="compare">Compare</option>
            <option value="redteam">Red-team</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
          <input
            type="text"
            aria-label="Filter by model"
            value={filters.model}
            onChange={(e) => {
              setLoading(true);
              updateFilters({ model: e.target.value });
            }}
            placeholder="Model ID (exact)…"
            className="h-7 w-48 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs text-slate-900 placeholder:text-slate-400"
          />

          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={filters.hadSensitive}
              onChange={(e) => {
                setLoading(true);
                updateFilters({ hadSensitive: e.target.checked });
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>Had sensitive data</span>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={filters.hadBlocked}
              onChange={(e) => {
                setLoading(true);
                updateFilters({ hadBlocked: e.target.checked });
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            <span>Had blocked chunks</span>
          </label>
        </div>
      </div>

      {exportNotice ? (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          {exportNotice}
        </div>
      ) : null}

      {error ? (
        <ErrorNotice
          title="Could not load audit log"
          message={error}
          actionHint="Check your filter parameters or click Refresh."
        />
      ) : null}

      {/* Dense table */}
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">User</th>
              <th className="px-3 py-2 font-medium">Action</th>
              <th className="px-3 py-2 text-right font-medium">Entities</th>
              <th className="px-3 py-2 text-right font-medium">Blocked</th>
              <th className="px-3 py-2 font-medium">Tier / Model</th>
              <th className="px-3 py-2 text-right font-medium">Tokens</th>
              <th className="px-3 py-2 text-right font-medium">Cost</th>
              <th className="px-3 py-2 font-medium">Outcome</th>
              <th className="px-3 py-2 font-medium">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} aria-busy="true">
                  <td colSpan={10} className="px-3 py-2.5">
                    <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-4">
                  <EmptyState
                    icon={ScrollText}
                    title="No audit entries match these filters"
                    description="Try broadening the date range or clearing active filters."
                  />
                </td>
              </tr>
            ) : (
              items.map((entry) => {
                const s = entry.summary;
                return (
                  <tr
                    key={entry.id}
                    onClick={() => setSelectedEntry(entry)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="whitespace-nowrap px-3 py-2 font-mono tabular-nums text-slate-500">
                      {formatTimestamp(entry.at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-900">{entry.actor?.name}</span>
                        {entry.actor?.role ? (
                          <Badge variant="accent" className="capitalize">
                            {entry.actor.role}
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-800">
                      {entry.action}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                      {s ? formatNumber(s.entityCount) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                      {s ? formatNumber(s.blockedChunkCount) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {s?.tier || s?.model ? (
                        <div className="flex items-center gap-1.5">
                          <span className="capitalize text-slate-700">{s.tier || '—'}</span>
                          <span className="font-mono text-slate-500">{s.model || ''}</span>
                          {s.selfHosted ? <Badge variant="success">Self-hosted</Badge> : null}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                      {s ? `${formatNumber(s.tokensIn)} / ${formatNumber(s.tokensOut)}` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                      {s ? formatCost(s.cost) : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {s?.outcome ? (
                        <Badge variant={outcomeVariant(s.outcome)} className="capitalize">
                          {s.outcome}
                        </Badge>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {s?.source ? (
                        <Badge variant="outline" className="capitalize">
                          {s.source}
                        </Badge>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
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
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title={selectedEntry ? selectedEntry.action : 'Audit entry'}
        description={selectedEntry ? `${selectedEntry.id} · ${formatTimestamp(selectedEntry.at)}` : ''}
      >
        {selectedEntry ? (
          <div className="space-y-4 text-xs">
            {selectedEntry.traceId ? (
              <div className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
                <span className="text-blue-900">
                  Trace <span className="font-mono font-medium">{selectedEntry.traceId}</span>
                </span>
                <Link
                  to={`/chat/trace/${encodeURIComponent(selectedEntry.traceId)}`}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <span>Open replay</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
            ) : null}

            <dl className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
              <div>
                <dt className="text-slate-500">Actor</dt>
                <dd className="mt-0.5 font-medium text-slate-900">
                  {selectedEntry.actor?.name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Role</dt>
                <dd className="mt-0.5 capitalize text-slate-900">
                  {selectedEntry.actor?.role || 'system'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Session ID</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-700">
                  {selectedEntry.sessionId || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Timestamp</dt>
                <dd className="mt-0.5 font-mono text-slate-700">
                  {selectedEntry.at ? new Date(selectedEntry.at).toISOString() : '—'}
                </dd>
              </div>
            </dl>

            <div>
              <h4 className="mb-1.5 font-semibold text-slate-800">Sanitized metadata</h4>
              <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800">
                {JSON.stringify(selectedEntry.meta || {}, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
