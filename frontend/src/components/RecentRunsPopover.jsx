import { useCallback, useEffect, useRef, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { history as fetchHistory } from '../lib/api';
import { formatCost, formatTimestamp } from '../lib/format';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { ErrorNotice } from './ui/ErrorNotice';

/**
 * Popover listing the user's last 10 runs from GET /api/me/history.
 * Clicking any run navigates to /chat/trace/:traceId.
 */
export function RecentRunsPopover() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const containerRef = useRef(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchHistory({ limit: 10 });
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setError(err?.message || 'Unable to load recent runs.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        loadHistory();
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="secondary"
        size="sm"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <History className="h-3.5 w-3.5" aria-hidden="true" />
        Recent runs
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Recent runs"
          className="absolute right-0 z-30 mt-1.5 w-80 rounded-md border border-slate-200 bg-white p-2 shadow-sm sm:w-96"
        >
          <div className="mb-1.5 flex items-center justify-between border-b border-slate-100 px-1.5 pb-1.5">
            <span className="text-xs font-semibold text-slate-900">Recent runs (last 10)</span>
            <button
              type="button"
              onClick={loadHistory}
              disabled={loading}
              aria-label="Refresh recent runs"
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          {loading && items.length === 0 ? (
            <div className="space-y-2 p-2" aria-busy="true">
              <div className="h-10 animate-pulse rounded bg-slate-100" />
              <div className="h-10 animate-pulse rounded bg-slate-100" />
              <div className="h-10 animate-pulse rounded bg-slate-100" />
            </div>
          ) : error ? (
            <div className="p-1">
              <ErrorNotice
                title="Could not load history"
                message={error}
                actionHint="Check your connection and click refresh."
              />
            </div>
          ) : items.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-slate-500">
              No saved runs yet. Send a message in Chat to record a trace.
            </p>
          ) : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {items.map((item) => (
                <li key={item.traceId}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate(`/chat/trace/${encodeURIComponent(item.traceId)}`);
                    }}
                    className="w-full rounded px-2 py-2 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
                  >
                    <p className="truncate font-mono text-xs text-slate-900">
                      {item.maskedPromptPreview || '(no preview)'}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        {item.tier ? (
                          <Badge variant="neutral" className="font-mono capitalize">
                            {item.tier}
                          </Badge>
                        ) : null}
                        <span className="font-mono">{item.model || '—'}</span>
                        {item.status && item.status !== 'ok' ? (
                          <Badge variant="danger">{item.status}</Badge>
                        ) : null}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatCost(item.cost)} · {formatTimestamp(item.createdAt)}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
