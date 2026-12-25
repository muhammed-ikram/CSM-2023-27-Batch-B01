import { API_BASE_URL, ApiError, getStoredToken } from './api';

/**
 * Parse filename from a Content-Disposition header if present.
 * @param {string | null} header
 * @param {string} fallback
 */
export function parseDownloadFilename(header, fallback) {
  if (!header) return fallback;
  const match = header.match(/filename="?([^";\r\n]+)"?/i);
  return match && match[1] ? match[1] : fallback;
}

/**
 * Download an authenticated export from the API using fetch + Authorization header + Blob.
 * Never uses a plain <a href> link to an API URL (tokens live in sessionStorage only).
 *
 * @param {{
 *   path: string,
 *   fallbackFilename: string,
 *   fetchFn?: typeof fetch,
 *   triggerDownload?: (blob: Blob, filename: string) => void,
 * }} params
 * @returns {Promise<{ filename: string, size: number, truncated: boolean }>}
 */
export async function downloadAuthenticatedBlob({
  path,
  fallbackFilename,
  fetchFn = globalThis.fetch,
  triggerDownload,
}) {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  let response;
  try {
    response = await fetchFn(url, { method: 'GET', headers });
  } catch {
    throw new ApiError('Unable to reach the Sentinel API for export.', {
      status: 0,
      code: 'NETWORK_ERROR',
      isNetworkError: true,
    });
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const msg =
      payload?.error?.message ||
      payload?.message ||
      `Export failed with status ${response.status}.`;
    throw new ApiError(msg, {
      status: response.status,
      code: payload?.error?.code || `HTTP_${response.status}`,
    });
  }

  const blob = await response.blob();
  const filename = parseDownloadFilename(
    response.headers.get('Content-Disposition'),
    fallbackFilename
  );
  const truncated = response.headers.get('X-Export-Truncated') === 'true';

  if (typeof triggerDownload === 'function') {
    triggerDownload(blob, filename);
  } else {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  return { filename, size: blob.size, truncated };
}
