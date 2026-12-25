import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, History, Info } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getTrace } from '../lib/api';
import { formatCost, formatTimestamp } from '../lib/format';
import { traceToRun } from '../lib/traceAdapter';
import { cn } from '../lib/utils';
import { PipelinePanel } from '../components/PipelinePanel';
import { RecentRunsPopover } from '../components/RecentRunsPopover';
import { Badge } from '../components/ui/Badge';
import { ErrorNotice } from '../components/ui/ErrorNotice';

export function ReplayPage() {
  const { traceId } = useParams();
  const { meta } = useAuth();
  const [fetchState, setFetchState] = useState({
    traceId: null,
    trace: null,
    error: null,
  });
  const [activeTab, setActiveTab] = useState('pipeline'); // below lg (1024px)

  useEffect(() => {
    let active = true;

    getTrace(traceId)
      .then((data) => {
        if (!active) return;
        setFetchState({ traceId, trace: data, error: null });
      })
      .catch((err) => {
        if (!active) return;
        setFetchState({
          traceId,
          trace: null,
          error: err?.message || 'Unable to load this trace.',
        });
      });

    return () => {
      active = false;
    };
  }, [traceId]);

  const loading = fetchState.traceId !== traceId;
  const trace = loading ? null : fetchState.trace;
  const error = loading ? null : fetchState.error;

  const run = useMemo(() => (trace ? traceToRun(trace) : null), [trace]);

  if (loading) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4" aria-busy="true" aria-label="Loading trace replay">
        <div className="h-10 w-full animate-pulse rounded-md bg-slate-200" />
        <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 rounded-md border border-slate-200 bg-white p-4 lg:col-span-5">
            <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
            <div className="h-20 w-full animate-pulse rounded bg-slate-100" />
            <div className="h-28 w-full animate-pulse rounded bg-slate-100" />
          </div>
          <div className="space-y-2 rounded-md border border-slate-200 bg-white p-4 lg:col-span-7">
            <div className="h-12 w-full animate-pulse rounded bg-slate-100" />
            <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
            <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
            <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !trace || !run) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 p-6">
        <div>
          <Link
            to="/chat"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Chat
          </Link>
        </div>
        <ErrorNotice
          title="Could not open trace replay"
          message={error || 'Trace data was unavailable.'}
          actionHint="Verify the trace ID or pick a saved run from Recent runs."
        />
      </div>
    );
  }

  const summary = trace.summary || null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Replay banner */}
      <div
        role="region"
        aria-label="Replay banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-100/80 px-4 py-2 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="accent">
            <History className="h-3 w-3" aria-hidden="true" />
            Replay
          </Badge>
          <span className="font-mono font-medium text-slate-900">{trace.traceId}</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600">{formatTimestamp(trace.createdAt)}</span>
          {trace.role ? (
            <>
              <span className="text-slate-400">·</span>
              <Badge variant="neutral" className="capitalize">
                {trace.role}
              </Badge>
            </>
          ) : null}
          {trace.department ? <Badge variant="outline">{trace.department}</Badge> : null}
        </div>

        <Link
          to="/chat"
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Chat
        </Link>
      </div>

      {/* Notice for live-only fields that are not stored in traces */}
      <div className="flex flex-wrap items-start gap-2 border-b border-slate-200 bg-white px-4 py-2 text-xs text-slate-600">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        <span>
          Stored trace replay: live-only fields are not persisted in MongoDB (raw retrieved chunk
          text <span className="font-mono">beforeText</span> and pre-scan{' '}
          <span className="font-mono">generate.output.maskedAnswer</span>; the post-scan masked
          response is shown instead). The final answer is re-demasked for your current role.
        </span>
      </div>

      {trace.vaultExpired ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs font-medium text-amber-900"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            Vault entries for this session have expired. Some placeholders remain unrestored in the
            replayed answer.
          </span>
        </div>
      ) : null}

      {/* Below 1024px: two tabs (Chat, Pipeline) */}
      <div
        role="tablist"
        aria-label="Replay view"
        className="flex border-b border-slate-200 bg-white px-4 lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chat'}
          onClick={() => setActiveTab('chat')}
          className={cn(
            'border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
            activeTab === 'chat'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          )}
        >
          Transcript
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pipeline'}
          onClick={() => setActiveTab('pipeline')}
          className={cn(
            'border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
            activeTab === 'pipeline'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          )}
        >
          Pipeline
        </button>
      </div>

      {/* Main split workspace: 40% Transcript / 60% Pipeline on >=1280px */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          aria-label="Replayed prompt and answer"
          className={cn(
            'flex min-h-0 flex-col border-slate-200 bg-white lg:w-[45%] lg:border-r xl:w-[40%]',
            activeTab === 'chat' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex'
          )}
        >
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            <div className="flex justify-end">
              <div className="max-w-[92%] space-y-1 rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-sm text-slate-900">
                <p className="text-[11px] font-medium uppercase tracking-wide text-blue-800">
                  Recorded prompt
                </p>
                <p className="whitespace-pre-wrap break-words">
                  {trace.originalPrompt || trace.maskedPromptPreview || '(unavailable)'}
                </p>
              </div>
            </div>

            <div className="flex justify-start">
              <div className="w-full rounded-md border border-slate-200 bg-white px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600">
                    Sentinel (re-demasked for your role)
                  </span>
                  <Badge variant={trace.status === 'ok' ? 'success' : 'danger'}>
                    {trace.status || 'ok'}
                  </Badge>
                </div>

                {typeof trace.answer === 'string' && trace.answer.length > 0 ? (
                  <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">
                    {trace.answer}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No final answer was recorded for this run.</p>
                )}

                {summary ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-1.5 font-mono text-xs text-slate-500">
                    <span>tier: {summary.tier || '—'}</span>
                    <span>·</span>
                    <span>model: {summary.model || '—'}</span>
                    <span>·</span>
                    <span>cost: {formatCost(summary.cost)}</span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        <section
          aria-label="Replayed Pipeline Inspector"
          className={cn(
            'min-h-0 lg:w-[55%] xl:w-[60%]',
            activeTab === 'pipeline'
              ? 'flex flex-1 flex-col lg:flex-none'
              : 'hidden lg:flex lg:flex-col'
          )}
        >
          <PipelinePanel
            run={run}
            llmMode={meta?.llmMode ?? null}
            headerActions={<RecentRunsPopover />}
          />
        </section>
      </div>
    </div>
  );
}
