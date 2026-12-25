import { AlertTriangle } from 'lucide-react';
import { formatNumber } from '../../lib/format';
import { PlaceholderHighlight } from '../EntityHighlight';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';

export function DemaskStageCard({
  output,
  maskedAnswer = null,
  finalAnswer = null,
  isReplay = false,
  vaultExpired = false,
}) {
  if (!output) {
    return <p className="text-xs text-slate-500">No de-masking data available.</p>;
  }

  const revealed = Array.isArray(output.revealed) ? output.revealed : [];
  const masked = Array.isArray(output.masked) ? output.masked : [];
  const redacted = Array.isArray(output.redacted) ? output.redacted : [];
  const unknown = Array.isArray(output.unknown) ? output.unknown : [];

  const resolvedFinal =
    typeof output.answer === 'string'
      ? output.answer
      : typeof finalAnswer === 'string'
        ? finalAnswer
        : null;

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          {
            label: 'Role applied',
            value: (
              <Badge variant="accent" className="font-mono capitalize">
                {output.role || '—'}
              </Badge>
            ),
          },
          {
            label: 'Placeholders',
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <Badge variant="success" className="font-mono">
                  Revealed: {formatNumber(revealed.length)}
                </Badge>
                <Badge variant="neutral" className="font-mono">
                  Kept masked: {formatNumber(masked.length)}
                </Badge>
                <Badge variant={redacted.length > 0 ? 'danger' : 'neutral'} className="font-mono">
                  Redacted: {formatNumber(redacted.length)}
                </Badge>
                {unknown.length > 0 ? (
                  <Badge variant="warning" className="font-mono">
                    Unknown: {formatNumber(unknown.length)}
                  </Badge>
                ) : null}
              </span>
            ),
          },
        ]}
      />

      {vaultExpired || unknown.length > 0 ? (
        <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            Some vault entries for this session have expired, so {unknown.length} placeholder(s)
            could not be restored during replay.
          </span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600">
            {isReplay ? 'Before (post-scan masked response)' : 'Before (masked answer from generate)'}
          </p>
          {typeof maskedAnswer === 'string' && maskedAnswer.length > 0 ? (
            <PlaceholderHighlight text={maskedAnswer} className="max-h-64 overflow-y-auto" />
          ) : (
            <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-500">
              Masked answer is not available for this run.
            </div>
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600">After (final answer)</p>
          {typeof resolvedFinal === 'string' && resolvedFinal.length > 0 ? (
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-900">
              {resolvedFinal}
            </div>
          ) : (
            <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-500">
              Final answer is not available.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
