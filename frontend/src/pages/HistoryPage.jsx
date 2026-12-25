import { useEffect, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { history as apiHistory } from '../lib/api';
import { formatCost, formatTimestamp } from '../lib/format';

function statusVariant(status) {
  if (status === 'ok') return 'success';
  if (status === 'aborted') return 'warning';
  if (status === 'error') return 'danger';
  return 'neutral';
}

export function HistoryPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    apiHistory({ limit: 25 })
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
        setNextCursor(res.nextCursor || null);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Failed to load your request history.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleRefresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiHistory({ limit: 25 });
      setItems(res.items || []);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err?.message || 'Failed to refresh your request history.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiHistory({ limit: 25, cursor: nextCursor });
      setItems((prev) => [...prev, ...(res.items || [])]);
      setNextCursor(res.nextCursor || null);
    } catch (err) {
      setError(err?.message || 'Failed to load more history.');
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-xl font-semibold leading-6 tracking-tight text-slate-900">
            My history
          </h1>
          <p className="mt-1 text-[13px] text-slate-500">
            Your own past chat runs. Click any row to open its full pipeline trace in the Inspector.
          </p>
        </div>
        <Button variant="secondary" size="md" onClick={handleRefresh} disabled={loading}>
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </Button>
      </div>

      {error ? (
        <ErrorNotice
          title="Could not load history"
          message={error}
          actionHint="Check that the backend is running and click Refresh."
          className="mb-3"
        />
      ) : null}

      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">Prompt preview (masked)</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Tier / Model</th>
              <th className="px-3 py-2 text-right font-medium">Cost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <tr key={idx} aria-busy="true">
                  <td colSpan={5} className="px-3 py-2.5">
                    <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4">
                  <EmptyState
                    icon={History}
                    title="No past runs yet"
                    description="Send a prompt in Chat and your saved pipeline traces will appear here."
                  />
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr
                  key={item.traceId}
                  onClick={() => navigate(`/chat/trace/${encodeURIComponent(item.traceId)}`)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-slate-500">
                    {formatTimestamp(item.createdAt)}
                  </td>
                  <td className="max-w-[380px] truncate px-3 py-2 font-mono text-xs text-slate-800">
                    {item.maskedPromptPreview || '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <Badge variant={statusVariant(item.status)} className="capitalize">
                      {item.status}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    <span className="capitalize text-slate-700">{item.tier || '—'}</span>
                    {item.model ? (
                      <span className="ml-1.5 font-mono text-slate-500">{item.model}</span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-700">
                    {formatCost(item.cost)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {nextCursor ? (
        <div className="mt-3 flex justify-center">
          <Button variant="secondary" onClick={handleLoadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
