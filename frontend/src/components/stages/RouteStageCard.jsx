import { ShieldAlert, Server } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';
import { ScoreBar } from '../ui/ScoreBar';

function extractClassifierReason(reasons) {
  if (!Array.isArray(reasons)) return null;
  return (
    reasons.find((r) => typeof r === 'string' && /classifier|embedding|heuristic alone/i.test(r)) ||
    null
  );
}

function extractSensitivityThreshold(sensitivity, reasons) {
  if (typeof sensitivity?.threshold === 'number' && Number.isFinite(sensitivity.threshold)) {
    return { value: sensitivity.threshold, inferred: false };
  }
  if (Array.isArray(reasons)) {
    for (const r of reasons) {
      if (typeof r !== 'string') continue;
      const match = r.match(/sensitivity score\s+[0-9.]+\s*>=\s*([0-9.]+)/i);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isFinite(parsed)) {
          return { value: parsed, inferred: false };
        }
      }
    }
  }
  return { value: null, inferred: true };
}

function tierBadgeVariant(tier) {
  if (tier === 'large') return 'accent';
  if (tier === 'medium') return 'neutral';
  return 'success';
}

export function RouteStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No routing decision available.</p>;
  }

  const complexity = output.complexity || {};
  const sensitivity = output.sensitivity || {};
  const reasons = Array.isArray(output.reasons) ? output.reasons : [];
  const classifierUsed = Boolean(output.classifierUsed) && typeof complexity.classifier === 'number';
  const classifierReason = !classifierUsed ? extractClassifierReason(reasons) : null;
  const thresholdInfo = extractSensitivityThreshold(sensitivity, reasons);
  const forced = Boolean(sensitivity.forced);
  const selfHosted = Boolean(output.selfHosted);

  return (
    <div className="space-y-3">
      <KeyValueList
        items={[
          {
            label: 'Chosen tier',
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <Badge variant={tierBadgeVariant(output.tier)} className="font-mono capitalize">
                  {output.tier || '—'}
                </Badge>
                {selfHosted ? (
                  <Badge variant="success">
                    <Server className="h-3 w-3" aria-hidden="true" />
                    Self-hosted
                  </Badge>
                ) : null}
                {forced ? (
                  <Badge variant="warning">
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                    Forced to self-hosted
                  </Badge>
                ) : null}
              </span>
            ),
          },
          {
            label: 'Task type',
            value: (
              <span className="font-mono text-xs text-slate-800">{output.taskType || 'general'}</span>
            ),
          },
        ]}
      />

      <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-2.5">
        <p className="text-xs font-medium text-slate-700">Complexity scores</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <span className="block text-xs text-slate-500">Heuristic</span>
            {typeof complexity.heuristic === 'number' ? (
              <ScoreBar value={complexity.heuristic} label="Heuristic complexity" />
            ) : (
              <span className="font-mono text-xs text-slate-400">—</span>
            )}
          </div>

          <div className="space-y-1">
            <span className="block text-xs text-slate-500">Classifier</span>
            {classifierUsed ? (
              <ScoreBar value={complexity.classifier} label="Classifier complexity" />
            ) : (
              <div className="space-y-0.5">
                <Badge variant="neutral">Not used</Badge>
                {classifierReason ? (
                  <p className="text-xs text-slate-500">{classifierReason}</p>
                ) : null}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <span className="block text-xs text-slate-500">Blended</span>
            {typeof complexity.blended === 'number' ? (
              <ScoreBar value={complexity.blended} label="Blended complexity" />
            ) : (
              <span className="font-mono text-xs text-slate-400">—</span>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50/70 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-700">Sensitivity score</p>
          <span className="font-mono text-xs text-slate-500">
            {thresholdInfo.value !== null
              ? `Threshold: ${thresholdInfo.value.toFixed(2)}`
              : 'Threshold: policy default (0.70)'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {typeof sensitivity.score === 'number' ? (
            <ScoreBar value={sensitivity.score} label="Sensitivity score" />
          ) : (
            <span className="font-mono text-xs text-slate-400">—</span>
          )}
          <span className="text-xs text-slate-600">
            {forced
              ? 'Reached sensitivity threshold; external tiers blocked.'
              : 'Below sensitivity threshold; standard tier routing applied.'}
          </span>
        </div>
      </div>

      {reasons.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-slate-600">Routing reasons</p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-700">
            {reasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-xs text-slate-500">No routing reasons recorded.</p>
      )}
    </div>
  );
}
