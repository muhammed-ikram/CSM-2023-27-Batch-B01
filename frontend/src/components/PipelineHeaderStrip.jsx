import { Server } from 'lucide-react';
import {
  COST_CURRENCY_NOTE,
  formatCost,
  formatDuration,
  formatNumber,
  formatSavingsPercent,
} from '../lib/format';
import { Badge } from './ui/Badge';

function MetricSkeleton() {
  return <div className="mt-1 h-4 w-16 animate-pulse rounded-sm bg-slate-200" aria-hidden="true" />;
}

/**
 * Compact metrics header strip above the 12 pipeline stage cards.
 * Shows tokens (in/out), cost, baseline, savings %, total latency, tier/model,
 * self-hosted badge, and Mock/Live badge. Renders skeletons while running without layout jump.
 */
export function PipelineHeaderStrip({ run, llmMode = null }) {
  const isRunning = run?.status === 'running';
  const summary = run?.result?.summary || null;

  const stageById = {};
  if (Array.isArray(run?.stages)) {
    for (const s of run.stages) {
      stageById[s.stage] = s;
    }
  }
  const genOut = stageById.generate?.output || null;
  const routeOut = stageById.route?.output || null;

  const tier = summary?.tier ?? genOut?.tier ?? routeOut?.tier ?? null;
  const model = summary?.model ?? genOut?.model ?? null;
  const selfHosted =
    summary?.selfHosted ?? genOut?.selfHosted ?? routeOut?.selfHosted ?? false;
  const tokensIn = summary?.tokensIn ?? genOut?.tokensIn ?? null;
  const tokensOut = summary?.tokensOut ?? genOut?.tokensOut ?? null;
  const cost = summary?.cost ?? genOut?.cost ?? null;
  const baselineCost = summary?.baselineCost ?? genOut?.baselineCost ?? null;
  const savings = summary?.savings ?? genOut?.savings ?? null;

  const sumStageMs = Array.isArray(run?.stages)
    ? run.stages.reduce((acc, s) => acc + (typeof s.durationMs === 'number' ? s.durationMs : 0), 0)
    : null;
  const totalLatencyMs =
    typeof summary?.latencyMs === 'number'
      ? summary.latencyMs
      : !isRunning && sumStageMs
        ? sumStageMs
        : null;

  const effectiveMode =
    llmMode ||
    (summary?.provider === 'mock' || genOut?.provider === 'mock'
      ? 'mock'
      : summary?.provider || genOut?.provider
        ? 'live'
        : null);

  const savingsPct = formatSavingsPercent(savings, baselineCost);
  const showSkeleton = isRunning && !summary;

  return (
    <div
      aria-label="Run summary metrics"
      aria-busy={showSkeleton}
      className="border-b border-slate-200 bg-white px-4 py-2.5"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 xl:grid-cols-6">
        {/* Tier & Model */}
        <div className="col-span-2 min-w-0 sm:col-span-3 xl:col-span-2">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Tier &amp; Model
          </span>
          {showSkeleton && !tier ? (
            <MetricSkeleton />
          ) : (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-xs font-medium capitalize text-slate-900">
                {tier || '—'}
              </span>
              {model ? (
                <span className="truncate font-mono text-xs text-slate-600" title={model}>
                  {model}
                </span>
              ) : null}
              {tier && selfHosted ? (
                <Badge variant="success">
                  <Server className="h-3 w-3" aria-hidden="true" />
                  Self-hosted
                </Badge>
              ) : null}
              {effectiveMode ? (
                <Badge variant={effectiveMode === 'live' ? 'success' : 'warning'}>
                  {effectiveMode === 'live' ? 'Live' : 'Mock'}
                </Badge>
              ) : null}
            </div>
          )}
        </div>

        {/* Tokens */}
        <div className="min-w-0">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Tokens (in / out)
          </span>
          {showSkeleton && tokensIn === null ? (
            <MetricSkeleton />
          ) : (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-900">
              {tokensIn !== null || tokensOut !== null
                ? `${formatNumber(tokensIn ?? 0)} / ${formatNumber(tokensOut ?? 0)}`
                : '—'}
            </p>
          )}
        </div>

        {/* Cost */}
        <div className="min-w-0">
          <span
            className="block text-[11px] font-medium uppercase tracking-wide text-slate-500"
            title={COST_CURRENCY_NOTE}
          >
            Cost (USD)
          </span>
          {showSkeleton && cost === null ? (
            <MetricSkeleton />
          ) : (
            <p
              className="mt-0.5 font-mono text-xs tabular-nums text-slate-900"
              title={COST_CURRENCY_NOTE}
            >
              {formatCost(cost)}
            </p>
          )}
        </div>

        {/* Baseline & Savings */}
        <div className="min-w-0">
          <span
            className="block text-[11px] font-medium uppercase tracking-wide text-slate-500"
            title={`Baseline is always-large tier (${COST_CURRENCY_NOTE})`}
          >
            Baseline / Savings
          </span>
          {showSkeleton && baselineCost === null ? (
            <MetricSkeleton />
          ) : (
            <p
              className="mt-0.5 font-mono text-xs tabular-nums text-slate-900"
              title={
                typeof savings === 'number'
                  ? `Saved ${formatCost(savings)} vs large tier (${COST_CURRENCY_NOTE})`
                  : undefined
              }
            >
              <span>{formatCost(baselineCost)}</span>
              {baselineCost !== null ? (
                <span className="ml-1.5 font-medium text-emerald-700">({savingsPct})</span>
              ) : null}
            </p>
          )}
        </div>

        {/* Latency */}
        <div className="min-w-0">
          <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Total latency
          </span>
          {showSkeleton && totalLatencyMs === null ? (
            <MetricSkeleton />
          ) : (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-900">
              {formatDuration(totalLatencyMs)}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
