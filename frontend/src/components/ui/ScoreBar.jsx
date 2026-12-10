import { cn } from '../../lib/utils';

/**
 * Compact horizontal score bar (0..1) with monospaced value label.
 * @param {{ value: number, label?: string, className?: string }} props
 */
export function ScoreBar({ value = 0, label, className }) {
  const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const pct = Math.round(clamped * 100);

  return (
    <div className={cn('flex items-center gap-2', className)}>
      {label ? <span className="text-xs text-slate-600">{label}</span> : null}
      <div
        className="h-1.5 w-20 overflow-hidden rounded-sm bg-slate-200"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label || 'Score'}
      >
        <div
          className="h-full bg-slate-700"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="font-mono text-xs text-slate-700">{clamped.toFixed(3)}</span>
    </div>
  );
}
