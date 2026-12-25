import { ArrowUpRight, CheckCircle2, Server, XCircle } from 'lucide-react';
import {
  COST_CURRENCY_NOTE,
  formatCost,
  formatDuration,
  formatNumber,
  formatSavingsPercent,
} from '../../lib/format';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';

function attemptBadgeVariant(status) {
  if (status === 'ok') return 'success';
  if (status === 'escalate') return 'warning';
  return 'danger';
}

export function GenerateStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No generation data available.</p>;
  }

  const attempts = Array.isArray(output.attempts) ? output.attempts : [];
  const savingsPct = formatSavingsPercent(output.savings, output.baselineCost);

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          {
            label: 'Final tier & model',
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <Badge variant="accent" className="font-mono capitalize">
                  {output.tier || '—'}
                </Badge>
                <span className="font-mono text-xs text-slate-800">{output.model || '—'}</span>
                {output.selfHosted ? (
                  <Badge variant="success">
                    <Server className="h-3 w-3" aria-hidden="true" />
                    Self-hosted
                  </Badge>
                ) : null}
                {output.escalated ? (
                  <Badge variant="warning">
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    Escalated
                  </Badge>
                ) : null}
              </span>
            ),
          },
          {
            label: 'Tokens',
            value: (
              <span className="font-mono tabular-nums text-xs text-slate-800">
                {formatNumber(output.tokensIn)} in · {formatNumber(output.tokensOut)} out
              </span>
            ),
          },
          {
            label: 'Latency',
            value: (
              <span className="font-mono tabular-nums text-xs text-slate-800">
                {formatDuration(output.latencyMs)}
              </span>
            ),
          },
          {
            label: 'Cost vs baseline',
            value: (
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-xs text-slate-800">
                  <span>Actual: {formatCost(output.cost)}</span>
                  <span className="text-slate-300">|</span>
                  <span title="Cost if the same tokens had been sent to the large tier">
                    Baseline (large): {formatCost(output.baselineCost)}
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="font-medium text-emerald-700">
                    Saved: {formatCost(output.savings)} ({savingsPct})
                  </span>
                </div>
                <p className="text-xs text-slate-500">{COST_CURRENCY_NOTE}</p>
              </div>
            ),
          },
        ]}
      />

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-slate-600">
          Attempts timeline ({attempts.length})
        </p>
        {attempts.length > 0 ? (
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">#</th>
                  <th className="px-2.5 py-1.5 font-medium">Tier</th>
                  <th className="px-2.5 py-1.5 font-medium">Status</th>
                  <th className="px-2.5 py-1.5 font-medium">Reason</th>
                  <th className="px-2.5 py-1.5 font-medium">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attempts.map((a, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-1.5 font-mono text-slate-500">{idx + 1}</td>
                    <td className="px-2.5 py-1.5 font-mono capitalize text-slate-800">
                      {a.tier || '—'}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Badge variant={attemptBadgeVariant(a.status)} className="font-mono">
                        {a.status === 'ok' ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : a.status === 'error' ? (
                          <XCircle className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        )}
                        {a.status || 'unknown'}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-700">
                      {a.reason || '—'}
                    </td>
                    <td className="px-2.5 py-1.5 font-mono tabular-nums text-slate-600">
                      {typeof a.tokensIn === 'number' || typeof a.tokensOut === 'number'
                        ? `${formatNumber(a.tokensIn ?? 0)} / ${formatNumber(a.tokensOut ?? 0)}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">No generation attempts recorded.</p>
        )}
      </div>
    </div>
  );
}
