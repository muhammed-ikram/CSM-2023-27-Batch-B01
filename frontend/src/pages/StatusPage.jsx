import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Server } from 'lucide-react';
import { API_BASE_URL, getHealth, getReady } from '../lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">System Status</h1>
          <p className="text-sm text-slate-500">
            Gateway API: <code className="rounded bg-slate-100 px-1.5 py-0.5">{API_BASE_URL}</code>
          </p>
        </div>
        <Button onClick={handleRefresh} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="h-5 w-5 text-slate-600" />
                <CardTitle>Backend Liveness (/api/health)</CardTitle>
              </div>
              {healthQuery.isLoading ? (
                <Badge>Checking...</Badge>
              ) : healthQuery.isError ? (
                <Badge variant="danger">Unreachable</Badge>
              ) : (
                <Badge variant={statusVariant(healthData?.status)}>
                  {healthData?.status || 'unknown'}
                </Badge>
              )}
            </div>
            <CardDescription>Cheap liveness check with no dependency calls.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-slate-600">
            {healthQuery.isError ? (
              <p className="text-rose-600">
                Could not reach backend at {API_BASE_URL}. Ensure the backend server is running.
              </p>
            ) : healthData ? (
              <dl className="grid grid-cols-2 gap-2">
                <dt className="font-medium text-slate-700">Service</dt>
                <dd>{healthData.service}</dd>
                <dt className="font-medium text-slate-700">Uptime</dt>
                <dd>{healthData.uptimeSeconds}s</dd>
                <dt className="font-medium text-slate-700">Timestamp</dt>
                <dd className="truncate">{healthData.timestamp}</dd>
              </dl>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>Backend Readiness (/api/ready)</CardTitle>
              {readyQuery.isLoading ? (
                <Badge>Checking...</Badge>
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
          <CardContent className="space-y-3 text-sm">
            {readyQuery.isError ? (
              <p className="text-rose-600">Readiness endpoint unreachable.</p>
            ) : (
              ['mongodb', 'qdrant', 'sidecar'].map((dep) => {
                const info = dependencies[dep];
                return (
                  <div
                    key={dep}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                  >
                    <div>
                      <p className="font-medium capitalize text-slate-900">{dep}</p>
                      {info?.error ? (
                        <p className="text-xs text-slate-500">{info.error}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {typeof info?.latencyMs === 'number' ? (
                        <span className="text-xs text-slate-400">{info.latencyMs} ms</span>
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
