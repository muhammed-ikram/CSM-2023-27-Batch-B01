import { ExternalLink, History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';

export function PersistStageCard({ output, traceSaved = null, isReplay = false }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No persistence data available.</p>;
  }

  const traceId = output.traceId || null;
  const isSaved = traceSaved !== false && Boolean(traceId);

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          {
            label: 'Trace ID',
            value: <span className="font-mono text-xs text-slate-900">{traceId || '—'}</span>,
          },
          {
            label: 'Trace status',
            value: (
              <Badge variant={isSaved ? 'success' : 'warning'}>
                {isSaved ? 'Saved' : 'Not saved'}
              </Badge>
            ),
          },
        ]}
      />

      {traceId && isSaved ? (
        isReplay ? (
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span>Currently viewing this stored trace in Replay mode.</span>
          </div>
        ) : (
          <div>
            <Link
              to={`/chat/trace/${encodeURIComponent(traceId)}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Open replay
            </Link>
          </div>
        )
      ) : null}
    </div>
  );
}
