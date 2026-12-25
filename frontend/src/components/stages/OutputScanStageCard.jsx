import { CheckCircle2 } from 'lucide-react';
import { getEntityColor } from '../../lib/entityColors';
import { formatNumber } from '../../lib/format';
import { Badge } from '../ui/Badge';

function actionBadgeVariant(action) {
  if (action === 'redacted') return 'danger';
  if (action === 'remasked') return 'warning';
  return 'neutral';
}

export function OutputScanStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No output scan data available.</p>;
  }

  const counts = output.counts || { remasked: 0, redacted: 0, unverified: 0, total: 0 };
  const findings = Array.isArray(output.findings) ? output.findings : [];
  const total = counts.total ?? findings.length;

  if (total === 0 && findings.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <span>No issues found. No unmasked sensitive values were detected in the model response.</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={counts.remasked > 0 ? 'warning' : 'neutral'} className="font-mono">
          Re-masked: {formatNumber(counts.remasked ?? 0)}
        </Badge>
        <Badge variant={counts.redacted > 0 ? 'danger' : 'neutral'} className="font-mono">
          Redacted: {formatNumber(counts.redacted ?? 0)}
        </Badge>
        <Badge variant="neutral" className="font-mono">
          Unverified: {formatNumber(counts.unverified ?? 0)}
        </Badge>
      </div>

      {findings.length > 0 ? (
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">#</th>
                <th className="px-2.5 py-1.5 font-medium">Entity type</th>
                <th className="px-2.5 py-1.5 font-medium">Action taken</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {findings.map((finding, idx) => {
                const color = getEntityColor(finding.type);
                return (
                  <tr key={`${finding.type}-${idx}`} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-1.5 font-mono text-slate-500">{idx + 1}</td>
                    <td className="px-2.5 py-1.5">
                      <span
                        className="inline-flex rounded border px-1.5 py-0.5 font-mono text-xs font-medium"
                        style={{
                          backgroundColor: color.bg,
                          borderColor: color.border,
                          color: color.text,
                        }}
                      >
                        {finding.type}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Badge variant={actionBadgeVariant(finding.action)} className="font-mono">
                        {finding.action}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      <p className="text-xs text-slate-500">
        Finding values are never stored or displayed; only entity types and actions are recorded.
      </p>
    </div>
  );
}
