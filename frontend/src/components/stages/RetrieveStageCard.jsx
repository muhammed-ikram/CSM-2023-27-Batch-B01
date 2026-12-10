import { Lock } from 'lucide-react';
import { formatClearanceName, formatRetrievalScope } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';
import { ScoreBar } from '../ui/ScoreBar';

function classificationVariant(level) {
  if (level >= 2) return 'danger';
  if (level === 1) return 'warning';
  return 'neutral';
}

export function RetrieveStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No retrieval data available.</p>;
  }

  const embedding = output.embedding || {};
  const chunks = Array.isArray(output.chunks) ? output.chunks : [];
  const hasBlockedField = Array.isArray(output.blockedChunks);
  const blockedChunks = hasBlockedField ? output.blockedChunks : [];

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          {
            label: 'Embedding',
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5 font-mono text-xs">
                <span>
                  {embedding.provider || '—'} / {embedding.model || '—'} ({embedding.dim ?? '—'}d)
                </span>
                <Badge variant={embedding.queryMasked ? 'success' : 'warning'}>
                  {embedding.queryMasked ? 'Query masked' : 'Query unmasked'}
                </Badge>
              </span>
            ),
          },
          {
            label: 'Role filter',
            value: formatRetrievalScope(output.filter),
          },
        ]}
      />

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-slate-600">
          Allowed chunks ({chunks.length})
        </p>
        {chunks.length > 0 ? (
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Document</th>
                  <th className="px-2.5 py-1.5 font-medium">Page</th>
                  <th className="px-2.5 py-1.5 font-medium">Department</th>
                  <th className="px-2.5 py-1.5 font-medium">Classification</th>
                  <th className="px-2.5 py-1.5 font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {chunks.map((c, idx) => (
                  <tr key={`${c.docId}-${c.page}-${idx}`} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-1.5 font-medium text-slate-900">{c.title}</td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-600">
                      {c.page ?? '—'}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Badge variant="neutral">{c.department}</Badge>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Badge variant={classificationVariant(c.classification_level)}>
                        {formatClearanceName(c.classification_level)}
                      </Badge>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <ScoreBar value={c.score} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No company documents matched this query within your access scope.
          </p>
        )}
      </div>

      {hasBlockedField ? (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <Lock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Blocked documents ({blockedChunks.length})</span>
          </p>
          {blockedChunks.length > 0 ? (
            <div className="space-y-1.5">
              {blockedChunks.map((b, idx) => (
                <div
                  key={`${b.docId}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-500"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-600">{b.title}</span>
                    <Badge variant="neutral">{b.department}</Badge>
                    <Badge variant="danger">
                      {formatClearanceName(b.classification_level)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-slate-600">{b.reason}</span>
                    <span className="font-mono text-slate-500">
                      {typeof b.score === 'number' ? b.score.toFixed(3) : '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">No higher-clearance hits were blocked.</p>
          )}
        </div>
      ) : (
        <p className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
          Documents above your clearance or outside your department scope are never retrieved.
        </p>
      )}
    </div>
  );
}
