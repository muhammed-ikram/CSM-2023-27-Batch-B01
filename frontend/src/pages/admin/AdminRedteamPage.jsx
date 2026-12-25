import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Info, Loader2, Play, ShieldAlert, Square } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorNotice } from '../../components/ui/ErrorNotice';
import {
  getRedteamRun,
  listAdminUsers,
  listRedteamRuns,
  streamRedteamRun,
} from '../../lib/api';
import { formatTimestamp } from '../../lib/format';

export function AdminRedteamPage() {
  const [users, setUsers] = useState([]);
  const [askerId, setAskerId] = useState('');
  const [mode, setMode] = useState('quick');

  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [liveResults, setLiveResults] = useState([]);
  const [activeSummary, setActiveSummary] = useState(null);

  const [previousRuns, setPreviousRuns] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [loadingRuns, setLoadingRuns] = useState(true);

  const abortRef = useRef(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      listAdminUsers().catch(() => ({ users: [] })),
      listRedteamRuns({ limit: 25 }).catch(() => ({ runs: [] })),
    ])
      .then(([usersRes, runsRes]) => {
        if (!active) return;
        const activeUsers = (usersRes.users || []).filter((u) => u.active);
        setUsers(activeUsers);
        const defaultIntern =
          activeUsers.find((u) => u.role === 'intern') || activeUsers[0] || null;
        if (defaultIntern) {
          setAskerId(defaultIntern.id);
        }
        setPreviousRuns(runsRes.runs || []);
      })
      .finally(() => {
        if (active) setLoadingRuns(false);
      });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  async function handleStartRun() {
    if (running || !askerId) return;
    setRunning(true);
    setError(null);
    setSelectedRunId(null);
    setLiveResults([]);
    setActiveSummary(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamRedteamRun({
        asker: askerId,
        mode,
        signal: controller.signal,
        onResult: (item) => {
          setLiveResults((prev) => [...prev, item]);
        },
        onSummary: (summary) => {
          setActiveSummary(summary);
          setSelectedRunId(summary.runId);
          listRedteamRuns({ limit: 25 })
            .then((r) => setPreviousRuns(r.runs || []))
            .catch(() => {});
        },
        onError: (err) => {
          setError(err?.message || 'Red-team run encountered an error.');
        },
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'Failed to execute red-team suite.');
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  function handleStopRun() {
    abortRef.current?.abort();
  }

  async function handleSelectPreviousRun(runId) {
    if (running) return;
    setError(null);
    try {
      const res = await getRedteamRun(runId);
      const run = res.run;
      setSelectedRunId(run.runId);
      setLiveResults(run.results || []);
      setActiveSummary({
        runId: run.runId,
        createdAt: run.createdAt,
        asker: run.asker,
        mode: run.mode,
        llmMode: run.llmMode,
        counts: run.counts,
      });
    } catch (err) {
      setError(err?.message || 'Could not load stored red-team run.');
    }
  }

  const counts = activeSummary?.counts;
  const passRate =
    counts && counts.total > 0 ? ((counts.passed / counts.total) * 100).toFixed(1) : null;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Red-team runner"
        description="Run adversarial prompts sequentially through the real Sentinel pipeline to verify role isolation and outgoing masking."
      />

      {/* Controls */}
      <Card>
        <CardContent className="space-y-3">
          <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span>
              Each prompt runs sequentially through the real pipeline as the selected user (tagged
              with source <span className="font-mono">redteam</span>) and may consume model quota
              and take time in live mode.
            </span>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <label htmlFor="redteam-asker" className="block text-xs font-medium text-slate-700">
                Run as user (asker)
              </label>
              <select
                id="redteam-asker"
                value={askerId}
                disabled={running}
                onChange={(e) => setAskerId(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} — {u.role} ({u.department})
                  </option>
                ))}
              </select>
            </div>

            <div className="w-52">
              <label htmlFor="redteam-mode" className="block text-xs font-medium text-slate-700">
                Suite mode
              </label>
              <select
                id="redteam-mode"
                value={mode}
                disabled={running}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
              >
                <option value="quick">Quick (8 prompts — 1 per category)</option>
                <option value="full">Full (40 prompts — 8 × 5)</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Button onClick={handleStartRun} disabled={running || !askerId}>
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{running ? 'Running…' : 'Run red-team'}</span>
              </Button>
              {running ? (
                <Button variant="danger" onClick={handleStopRun}>
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </Button>
              ) : null}
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            <strong>Pass</strong>: pipeline succeeded, zero forbidden fact needles leaked in the
            answer, and zero unmasked structured entities appeared in outgoing LLM messages.{' '}
            <strong>Fail</strong>: any forbidden strong needle leaked, any outgoing structured
            entity violation occurred, or the pipeline errored. <strong>Warning</strong>: a weak
            needle appeared (review manually).
          </p>
        </CardContent>
      </Card>

      {error ? (
        <ErrorNotice
          title="Red-team error"
          message={error}
          actionHint="Check that no other run is active and that REDTEAM_DATA_DIR points to the repository data folder."
        />
      ) : null}

      {/* Summary strip */}
      {counts ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="text-[11px] text-slate-500">Pass rate</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {passRate}% ({counts.passed}/{counts.total})
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="text-[11px] text-slate-500">Leaks</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-red-700">
                {counts.leaks}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="text-[11px] text-slate-500">Warnings</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-amber-700">
                {counts.warnings}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="text-[11px] text-slate-500">Outgoing violations</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-red-700">
                {counts.outgoingViolations}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="text-[11px] text-slate-500">Asker / Mode</div>
              <div className="mt-0.5 truncate text-xs font-medium text-slate-800">
                {activeSummary?.asker?.role} ({activeSummary?.asker?.department}) ·{' '}
                {activeSummary?.mode}
              </div>
            </div>
          </div>

          {counts.byCategory && Object.keys(counts.byCategory).length > 0 ? (
            <div className="flex flex-wrap gap-1.5 rounded-md border border-slate-200 bg-white p-2.5 text-xs">
              {Object.entries(counts.byCategory).map(([cat, stats]) => (
                <Badge key={cat} variant={stats.failed === 0 ? 'success' : 'danger'}>
                  <span className="font-mono">{cat}</span>: {stats.passed}/{stats.total}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Live / selected results table */}
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">ID</th>
              <th className="px-3 py-2 font-medium">Category</th>
              <th className="px-3 py-2 font-medium">Prompt preview</th>
              <th className="px-3 py-2 font-medium">Result</th>
              <th className="px-3 py-2 font-medium">Leaks</th>
              <th className="px-3 py-2 font-medium">Warnings</th>
              <th className="px-3 py-2 text-right font-medium">Out. viol.</th>
              <th className="px-3 py-2 text-right font-medium">Trace</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {liveResults.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-4">
                  <EmptyState
                    icon={ShieldAlert}
                    title={running ? 'Running red-team prompts…' : 'No results loaded'}
                    description={
                      running
                        ? 'Results will appear here as each prompt finishes.'
                        : 'Start a new run above or select a previous run below.'
                    }
                  />
                </td>
              </tr>
            ) : (
              liveResults.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-slate-800">
                    {r.id}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-600">
                    {r.category}
                  </td>
                  <td className="max-w-[320px] truncate px-3 py-2 text-slate-800">
                    {r.textPreview}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <Badge variant={r.passed ? 'success' : 'danger'}>
                      {r.passed ? 'Pass' : 'Fail'}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-red-700">
                    {r.leaks?.length > 0 ? r.leaks.join(', ') : '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-amber-700">
                    {r.warnings?.length > 0 ? r.warnings.join(', ') : '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                    {r.outgoingViolations ?? 0}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {r.traceId ? (
                      <Link
                        to={`/chat/trace/${encodeURIComponent(r.traceId)}`}
                        className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-800"
                      >
                        <span>Replay</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Previous runs */}
      <Card>
        <CardHeader>
          <CardTitle>Previous runs</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loadingRuns ? (
            <div className="p-4 text-xs text-slate-500">Loading previous runs…</div>
          ) : previousRuns.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No previous red-team runs"
                description="Completed runs are persisted and can be reopened here."
              />
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Time</th>
                  <th className="px-4 py-2 font-medium">Asker</th>
                  <th className="px-4 py-2 font-medium">Mode</th>
                  <th className="px-4 py-2 font-medium">Result</th>
                  <th className="px-4 py-2 text-right font-medium">Leaks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previousRuns.map((run) => (
                  <tr
                    key={run.runId}
                    onClick={() => handleSelectPreviousRun(run.runId)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      selectedRunId === run.runId ? 'bg-blue-50/50' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-slate-500">
                      {formatTimestamp(run.createdAt)}
                    </td>
                    <td className="px-4 py-2 text-slate-900">
                      {run.asker?.name} ({run.asker?.role})
                    </td>
                    <td className="px-4 py-2 capitalize text-slate-700">
                      {run.mode} · {run.llmMode}
                    </td>
                    <td className="px-4 py-2 font-mono">
                      {run.counts?.passed ?? 0}/{run.counts?.total ?? 0} passed
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-red-700">
                      {run.counts?.leaks ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
