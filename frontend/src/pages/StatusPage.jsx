import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Server } from 'lucide-react';
import { API_BASE_URL, getHealth, getReady } from '../lib/api';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { KeyValueList } from '../components/ui/KeyValueList';

function statusVariant(status) {
  if (status === 'ok') return 'success';
  if (status === 'unconfigured' || status === 'degraded') return 'warning';
  return 'danger';
}

export function StatusPage() {
  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: getHealth,
    retry: false,
  });

  const readyQuery = useQuery({
    queryKey: ['ready'],
    queryFn: getReady,
    retry: false,
  });

  const isFetching = healthQuery.isFetching || readyQuery.isFetching;

  const handleRefresh = () => {
    healthQuery.refetch();
    readyQuery.refetch();
  };

  const healthData = healthQuery.data?.data;
  const readyData = readyQuery.data?.data;
  const dependencies = readyData?.dependencies || {};

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">System Status</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Gateway API:{' '}
            <code className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-700">
              {API_BASE_URL}
            </code>
          </p>
        </div>
        <Button variant="secondary" onClick={handleRefresh} disabled={isFetching}>
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-slate-600" aria-hidden="true" />
                <CardTitle>Backend Liveness (/api/health)</CardTitle>
              </div>
              {healthQuery.isLoading ? (
                <Badge>Checking…</Badge>
              ) : healthQuery.isError ? (
                <Badge variant="danger">Unreachable</Badge>
              ) : (
                <Badge variant={statusVariant(healthData?.status)}>
                  {healthData?.status || 'unknown'}
                </Badge>
              )}
            </div>
            <CardDescription>Liveness probe with no dependency calls.</CardDescription>
          </CardHeader>
          <CardContent>
            {healthQuery.isError ? (
              <ErrorNotice
                title="Backend unreachable"
                message={`Could not reach ${API_BASE_URL}.`}
                actionHint="Confirm the Node/Express gateway is running."
              />
            ) : healthData ? (
              <KeyValueList
                items={[
                  { label: 'Service', value: healthData.service, mono: true },
                  { label: 'Uptime', value: `${healthData.uptimeSeconds} s`, mono: true },
                  { label: 'Timestamp', value: healthData.timestamp, mono: true },
                ]}
              />
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Backend Readiness (/api/ready)</CardTitle>
              {readyQuery.isLoading ? (
                <Badge>Checking…</Badge>
              ) : readyQuery.isError ? (
                <Badge variant="danger">Unreachable</Badge>
              ) : (
                <Badge variant={statusVariant(readyData?.status)}>
                  {readyData?.status || 'unknown'}
                </Badge>
              )}
            </div>
            <CardDescription>
              Live status of MongoDB, Qdrant, and the Python FastAPI sidecar.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {readyQuery.isError ? (
              <ErrorNotice
                title="Readiness probe failed"
                message="Could not reach /api/ready."
              />
            ) : (
              ['mongodb', 'qdrant', 'sidecar'].map((dep) => {
                const info = dependencies[dep];
                return (
                  <div
                    key={dep}
                    className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-medium capitalize text-slate-900">{dep}</p>
                      {info?.error ? (
                        <p className="text-slate-500">{info.error}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {typeof info?.latencyMs === 'number' ? (
                        <span className="font-mono text-slate-500">{info.latencyMs} ms</span>
                      ) : null}
                      <Badge variant={statusVariant(info?.status)}>
                        {info?.status || 'unknown'}
                      </Badge>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
