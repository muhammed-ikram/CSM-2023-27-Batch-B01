import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  Loader2,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import { formatDuration } from '../lib/format';
import { cn } from '../lib/utils';
import { ErrorNotice } from './ui/ErrorNotice';

function StatusIcon({ status }) {
  if (status === 'ok') {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-label="Completed" />;
  }
  if (status === 'error') {
    return <XCircle className="h-4 w-4 shrink-0 text-red-600" aria-label="Failed" />;
  }
  if (status === 'running') {
    return (
      <Loader2
        className="h-4 w-4 shrink-0 animate-spin text-blue-600"
        aria-label="Running"
      />
    );
  }
  if (status === 'skipped') {
    return <MinusCircle className="h-4 w-4 shrink-0 text-slate-400" aria-label="Skipped" />;
  }
  return <Circle className="h-4 w-4 shrink-0 text-slate-300" aria-label="Pending" />;
}

/**
 * Reusable collapsible pipeline stage card.
 * Supports controlled or uncontrolled expansion, Raw JSON toggle, loading skeleton, and error state.
 */
export function StageCard({
  index,
  name,
  description,
  status = 'pending',
  durationMs = null,
  summary = '',
  rawPayload = null,
  errorMessage = null,
  expanded,
  onToggleExpand,
  defaultRawOnly = false,
  children,
}) {
  const [internalExpanded, setInternalExpanded] = useState(status === 'error');
  const [showRaw, setShowRaw] = useState(defaultRawOnly);

  const isControlled = typeof expanded === 'boolean';
  const isExpanded = isControlled ? expanded : internalExpanded;

  const handleToggle = () => {
    if (isControlled && typeof onToggleExpand === 'function') {
      onToggleExpand();
    } else {
      setInternalExpanded((v) => !v);
    }
  };

  const isPending = status === 'pending';
  const isRunning = status === 'running';
  const isError = status === 'error';

  return (
    <section
      className={cn(
        'rounded-md border bg-white transition-colors',
        isError
          ? 'border-red-200'
          : isRunning
            ? 'border-blue-200'
            : isPending
              ? 'border-slate-200/80 bg-slate-50/40'
              : 'border-slate-200'
      )}
      aria-label={`Stage ${index}: ${name}`}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          onClick={handleToggle}
          aria-expanded={isExpanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          {isExpanded ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          )}
          <StatusIcon status={status} />
          <span className="font-mono text-xs text-slate-400">
            {String(index).padStart(2, '0')}
          </span>
          <span
            className={cn(
              'shrink-0 text-[13px] font-medium',
              isPending ? 'text-slate-400' : 'text-slate-900'
            )}
          >
            {name}
          </span>
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-xs',
              isError ? 'text-red-700' : 'text-slate-500'
            )}
            title={summary || description}
          >
            {summary || (isPending ? description : '')}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {formatDuration(durationMs)}
          </span>
          {!isPending && rawPayload !== null && !defaultRawOnly ? (
            <button
              type="button"
              onClick={() => {
                setShowRaw((prev) => !prev);
                if (!isExpanded) handleToggle();
              }}
              aria-pressed={showRaw}
              title="Toggle Raw JSON"
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-xs transition-colors',
                showRaw
                  ? 'border-blue-200 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              )}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              JSON
            </button>
          ) : null}
        </div>
      </div>

      {isExpanded ? (
        <div className="border-t border-slate-100 px-3 py-3 text-[13px]">
          {isRunning ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading stage output">
              <div className="h-3 w-1/3 animate-pulse rounded-sm bg-slate-200" />
              <div className="h-3 w-2/3 animate-pulse rounded-sm bg-slate-100" />
              <div className="h-3 w-1/2 animate-pulse rounded-sm bg-slate-100" />
            </div>
          ) : isPending ? (
            <p className="text-xs text-slate-500">Waiting for earlier stages to complete.</p>
          ) : isError ? (
            <div className="space-y-2">
              <ErrorNotice
                title="Stage failed"
                message={errorMessage || 'This stage reported an error.'}
              />
              {rawPayload ? (
                <pre className="max-h-64 overflow-auto rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800">
                  {JSON.stringify(rawPayload, null, 2)}
                </pre>
              ) : null}
            </div>
          ) : showRaw || defaultRawOnly ? (
            <pre className="max-h-80 overflow-auto rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800">
              {JSON.stringify(rawPayload, null, 2)}
            </pre>
          ) : (
            children
          )}
        </div>
      ) : null}
    </section>
  );
}
