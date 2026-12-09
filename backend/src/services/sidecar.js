import { getEnv } from '../config/env.js';

const DEFAULT_TIMEOUT_MS = 30000;

export class SidecarError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   */
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'SidecarError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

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

/**
 * Map a fetch failure (timeout or network error) into a safe SidecarError.
 * @param {unknown} err
 * @returns {SidecarError}
 */
function mapNetworkError(err) {
  if (err instanceof SidecarError) {
    return err;
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new SidecarError(504, 'SIDECAR_TIMEOUT', 'Sidecar request timed out.');
  }
  return new SidecarError(502, 'SIDECAR_UNREACHABLE', 'Sidecar service is unreachable.');
}

/**
 * Extract a structured SidecarError from a non-2xx HTTP response.
 * @param {Response} res
 * @returns {Promise<SidecarError>}
 */
async function mapResponseError(res) {
  let code = 'SIDECAR_ERROR';
  let message = `Sidecar returned HTTP ${res.status}.`;
  try {
    const body = await res.json();
    if (body?.error && typeof body.error === 'object') {
      if (typeof body.error.code === 'string') code = body.error.code;
      if (typeof body.error.message === 'string') message = body.error.message;
    } else if (typeof body?.detail === 'string') {
      message = body.detail;
    }
  } catch {
    // Keep default safe message
  }
  const status = res.status >= 400 && res.status < 600 ? res.status : 502;
  return new SidecarError(status, code, message);
}

/**
 * Create a sidecar HTTP client with timeout, X-Internal-Key header, and structured error mapping.
 * @param {{
 *   baseUrl?: string,
 *   apiKey?: string,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 * }} [options]
 */
export function createSidecarClient(options = {}) {
  const getBaseUrl = () => (options.baseUrl || getEnv().SIDECAR_URL).replace(/\/+$/, '');
  const getApiKey = () =>
    options.apiKey !== undefined ? options.apiKey : getEnv().SIDECAR_API_KEY || '';
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl || fetch;

  function buildHeaders(extra = {}) {
    const headers = { ...extra };
    const key = getApiKey().trim();
    if (key) {
      headers['X-Internal-Key'] = key;
    }
    return headers;
  }

  /**
   * Call POST /parse on the sidecar with multipart form field `file`.
   * @param {{ buffer: Buffer, filename: string, mimeType?: string }} params
   */
  async function parseFile({ buffer, filename, mimeType = 'application/octet-stream' }) {
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType });
    form.append('file', blob, filename);

    let res;
    try {
      res = await fetchImpl(`${getBaseUrl()}/parse`, {
        method: 'POST',
        headers: buildHeaders(),
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw mapNetworkError(err);
    }

    if (!res.ok) {
      throw await mapResponseError(res);
    }
    return res.json();
  }

  /**
   * Call POST /chunk on the sidecar.
   * @param {{ pages: Array<{ page: number, text: string }>, chunkTokens?: number, overlapRatio?: number }} params
   */
  async function chunkPages({ pages, chunkTokens = 500, overlapRatio = 0.12 }) {
    let res;
    try {
      res = await fetchImpl(`${getBaseUrl()}/chunk`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ pages, chunkTokens, overlapRatio }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw mapNetworkError(err);
    }

    if (!res.ok) {
      throw await mapResponseError(res);
    }
    return res.json();
  }

  /**
   * Call POST /detect on the sidecar.
   * @param {{ text: string, dictionary?: Array<{ term: string, type: string }>, signal?: AbortSignal }} params
   * @returns {Promise<{ entities: Array<{ type: string, start: number, end: number, text?: string, detector: string, confidence: number }>, mode?: string }>}
   */
  async function detect({ text, dictionary = [], signal }) {
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

    let res;
    try {
      res = await fetchImpl(`${getBaseUrl()}/detect`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text, dictionary }),
        signal: combinedSignal,
      });
    } catch (err) {
      if (signal?.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        abortErr.code = 'ABORTED';
        throw abortErr;
      }
      throw mapNetworkError(err);
    }

    if (!res.ok) {
      throw await mapResponseError(res);
    }
    return res.json();
  }

  return {
    parseFile,
    chunkPages,
    detect,
  };
}
