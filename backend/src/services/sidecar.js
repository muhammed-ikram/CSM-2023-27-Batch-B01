import { getEnv } from '../config/env.js';

/**
 * Check Python FastAPI sidecar health via GET /health.
 * @returns {Promise<{ status: 'ok' | 'down', latencyMs: number, error?: string }>}
 */
export async function checkSidecarHealth() {
  const env = getEnv();
  const url = `${env.SIDECAR_URL.replace(/\/+$/, '')}/health`;
  const start = performance.now();

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return { status: 'down', latencyMs, error: `Sidecar returned HTTP ${res.status}` };
    }
    const body = await res.json();
    if (body?.status !== 'ok') {
      return { status: 'down', latencyMs, error: 'Sidecar returned non-ok status' };
    }
    return { status: 'ok', latencyMs };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.cause?.message
          ? `${err.message}: ${err.cause.message}`
          : err.message
        : 'Sidecar unreachable';
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      error: message,
    };
  }
}
