const rawBaseUrl = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

/**
 * Perform a JSON request against the Sentinel backend API.
 * @param {string} path
 * @param {RequestInit} [options]
 */
export async function apiRequest(path, options = {}) {
  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    data,
  };
}

export function getHealth() {
  return apiRequest('/api/health');
}

export function getReady() {
  return apiRequest('/api/ready');
}

export { API_BASE_URL };
