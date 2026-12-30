import { createSseParser } from './sseParser';

/**
 * Single documented dev fallback for VITE_API_URL when running Vite locally.
 * In production builds (Vercel), set VITE_API_URL in project environment variables.
 */
const DEV_FALLBACK_API_URL = 'http://localhost:4000';
const rawBaseUrl = import.meta.env.VITE_API_URL || DEV_FALLBACK_API_URL;
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

export const TOKEN_STORAGE_KEY = 'sentinel_jwt';

/**
 * Typed error thrown by all API client methods.
 */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, requestId?: string | null, issues?: Array<{ path?: string, message: string }>, isNetworkError?: boolean }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = meta.status ?? 0;
    this.code = meta.code || 'API_ERROR';
    this.requestId = meta.requestId ?? null;
    this.issues = Array.isArray(meta.issues) ? meta.issues : [];
    this.isNetworkError = Boolean(meta.isNetworkError);
  }
}

/** @type {((reason?: string) => void) | null} */
let unauthorizedHandler = null;

/**
 * Register a global 401 handler (called by AuthContext to clear sessionStorage and redirect).
 * @param {((reason?: string) => void) | null} handler
 */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

/**
 * Read the JWT from sessionStorage exclusively.
 * @returns {string | null}
 */
export function getStoredToken() {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Store the JWT in sessionStorage only.
 * @param {string} token
 */
export function setStoredToken(token) {
  window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
}

/**
 * Remove the JWT from sessionStorage.
 */
export function clearStoredToken() {
  try {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function buildUrl(path) {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

function parseApiError(status, payload, fallbackMessage) {
  const errObj = payload && typeof payload === 'object' ? payload.error : null;
  const message =
    (errObj && typeof errObj.message === 'string' && errObj.message) ||
    (payload && typeof payload.message === 'string' && payload.message) ||
    fallbackMessage ||
    `Request failed with status ${status}`;
  const code =
    (errObj && typeof errObj.code === 'string' && errObj.code) || `HTTP_${status}`;
  const requestId =
    (errObj && typeof errObj.requestId === 'string' && errObj.requestId) || null;
  const issues = errObj && Array.isArray(errObj.issues) ? errObj.issues : [];
  return new ApiError(message, { status, code, requestId, issues });
}

function handleUnauthorized(skipUnauthorizedHandler, message) {
  if (skipUnauthorizedHandler) return;
  clearStoredToken();
  if (typeof unauthorizedHandler === 'function') {
    unauthorizedHandler(message || 'Your session has expired. Please sign in again.');
  }
}

/**
 * Core JSON request helper with Bearer auth, typed errors, and 401 handling.
 * @param {string} path
 * @param {RequestInit & { auth?: boolean, skipUnauthorizedHandler?: boolean }} [options]
 */
export async function apiRequest(path, options = {}) {
  const { auth = true, skipUnauthorizedHandler = false, headers: extraHeaders, ...fetchOpts } = options;
  const headers = new Headers(extraHeaders || {});

  const isFormData = typeof FormData !== 'undefined' && fetchOpts.body instanceof FormData;
  if (!isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let response;
  try {
    response = await fetch(buildUrl(path), {
      ...fetchOpts,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the Sentinel API. Check that the backend server is running and try again.',
      { status: 0, code: 'NETWORK_ERROR', isNetworkError: true }
    );
  }

  const payload = await response.json().catch(() => null);

  if (response.status === 401) {
    const err = parseApiError(401, payload, 'Authentication required.');
    handleUnauthorized(skipUnauthorizedHandler, err.message);
    throw err;
  }

  if (!response.ok) {
    throw parseApiError(response.status, payload);
  }

  return payload;
}

export function login({ email, password }) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    auth: false,
    skipUnauthorizedHandler: true,
    body: JSON.stringify({ email, password }),
  });
}

export function me() {
  return apiRequest('/api/auth/me', { method: 'GET' });
}

export function meta() {
  return apiRequest('/api/meta', { method: 'GET' });
}

export function uploadAttachment({ file, sessionId, signal }) {
  const formData = new FormData();
  formData.append('file', file);
  if (sessionId) {
    formData.append('sessionId', sessionId);
  }
  return apiRequest('/api/attachments', {
    method: 'POST',
    body: formData,
    signal,
  });
}

export function history({ limit = 10, cursor } = {}) {
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(limit));
  if (cursor) params.set('cursor', cursor);
  const qs = params.toString();
  return apiRequest(`/api/me/history${qs ? `?${qs}` : ''}`, { method: 'GET' });
}

export function getTrace(traceId) {
  return apiRequest(`/api/traces/${encodeURIComponent(traceId)}`, { method: 'GET' });
}

// --- Admin Documents ---

export function listAdminDocuments() {
  return apiRequest('/api/admin/documents', { method: 'GET' });
}

export function getAdminDocument(docId) {
  return apiRequest(`/api/admin/documents/${encodeURIComponent(docId)}`, { method: 'GET' });
}

export function getAdminDocumentChunks(docId, { page = 1, limit = 20 } = {}) {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  return apiRequest(
    `/api/admin/documents/${encodeURIComponent(docId)}/chunks?${params.toString()}`,
    { method: 'GET' }
  );
}

export function uploadAdminDocument({ file, department, classification, title, signal }) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('department', department);
  formData.append('classification', String(classification));
  if (typeof title === 'string' && title.trim()) {
    formData.append('title', title.trim());
  }
  return apiRequest('/api/admin/documents', {
    method: 'POST',
    body: formData,
    signal,
  });
}

export function updateAdminDocument(docId, { department, classification }) {
  const body = {};
  if (department !== undefined) body.department = department;
  if (classification !== undefined) body.classification = classification;
  return apiRequest(`/api/admin/documents/${encodeURIComponent(docId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteAdminDocument(docId) {
  return apiRequest(`/api/admin/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
}

// --- Admin Dictionary ---

export function listDictionaryTerms() {
  return apiRequest('/api/admin/dictionary', { method: 'GET' });
}

export function createDictionaryTerm({ term, type }) {
  return apiRequest('/api/admin/dictionary', {
    method: 'POST',
    body: JSON.stringify({ term, type }),
  });
}

export function deleteDictionaryTerm(id) {
  return apiRequest(`/api/admin/dictionary/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- Admin Policy ---

export function getAdminPolicy() {
  return apiRequest('/api/admin/policy', { method: 'GET' });
}

export function updateAdminPolicy(policyPayload) {
  return apiRequest('/api/admin/policy', {
    method: 'PUT',
    body: JSON.stringify(policyPayload),
  });
}

// --- Admin Users ---

export function listAdminUsers() {
  return apiRequest('/api/admin/users', { method: 'GET' });
}

// --- Admin Audit ---

export function listAdminAudit(queryObj = {}) {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(queryObj)) {
    if (val !== undefined && val !== null && val !== '') {
      params.set(key, String(val));
    }
  }
  const qs = params.toString();
  return apiRequest(`/api/admin/audit${qs ? `?${qs}` : ''}`, { method: 'GET' });
}

export function getAdminAuditSummary({ from, to } = {}) {
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const qs = params.toString();
  return apiRequest(`/api/admin/audit/summary${qs ? `?${qs}` : ''}`, { method: 'GET' });
}

export function recordAdminAuditOpened() {
  return apiRequest('/api/admin/audit/opened', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// --- Admin Vault ---

export function listVaultSessions({ limit = 50, cursor } = {}) {
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(limit));
  if (cursor) params.set('cursor', cursor);
  const qs = params.toString();
  return apiRequest(`/api/admin/vault/sessions${qs ? `?${qs}` : ''}`, { method: 'GET' });
}

export function getVaultSessionEntries(sessionId) {
  return apiRequest(`/api/admin/vault/sessions/${encodeURIComponent(sessionId)}/entries`, {
    method: 'GET',
  });
}

export function revealVaultSession(sessionId) {
  return apiRequest(`/api/admin/vault/sessions/${encodeURIComponent(sessionId)}/reveal`, {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
  });
}

export function purgeVaultSession(sessionId) {
  return apiRequest(`/api/admin/vault/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

// --- Admin Red-team ---

export function listRedteamRuns({ limit = 25 } = {}) {
  return apiRequest(`/api/admin/redteam/runs?limit=${encodeURIComponent(String(limit))}`, {
    method: 'GET',
  });
}

export function getRedteamRun(runId) {
  return apiRequest(`/api/admin/redteam/runs/${encodeURIComponent(runId)}`, {
    method: 'GET',
  });
}

export function deleteRedteamRun(runId) {
  return apiRequest(`/api/admin/redteam/runs/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
  });
}

export function deleteRedteamRuns(runIds) {
  return apiRequest('/api/admin/redteam/runs/delete', {
    method: 'POST',
    body: JSON.stringify({ runIds }),
  });
}

/**
 * Stream POST /api/admin/redteam/run over SSE using fetch + ReadableStream.
 * @param {{
 *   asker: string,
 *   mode: 'quick' | 'full',
 *   signal?: AbortSignal,
 *   onResult?: (item: any) => void,
 *   onSummary?: (summary: any) => void,
 *   onError?: (err: { code?: string, message?: string }) => void,
 * }} params
 */
export async function streamRedteamRun({ asker, mode, signal, onResult, onSummary, onError }) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  });
  const token = getStoredToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response;
  try {
    response = await fetch(buildUrl('/api/admin/redteam/run'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ asker, mode }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Unable to reach the Sentinel API. Check that the backend server is running and try again.',
      { status: 0, code: 'NETWORK_ERROR', isNetworkError: true }
    );
  }

  if (response.status === 401) {
    const payload = await response.json().catch(() => null);
    const err = parseApiError(401, payload, 'Your session has expired. Please sign in again.');
    handleUnauthorized(false, err.message);
    throw err;
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw parseApiError(response.status, payload);
  }

  if (!response.body) {
    throw new ApiError('Streaming response body is unavailable in this browser.', {
      status: response.status,
      code: 'STREAM_UNAVAILABLE',
    });
  }

  const parser = createSseParser(({ event, data }) => {
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      parsed = { message: data };
    }
    if (event === 'attack_result' && typeof onResult === 'function') {
      onResult(parsed);
    } else if (event === 'summary' && typeof onSummary === 'function') {
      onSummary(parsed);
    } else if (event === 'error' && typeof onError === 'function') {
      onError(parsed);
    }
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    const remainder = decoder.decode();
    if (remainder) parser.feed(remainder);
    parser.end();
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError(
      'Stream connection dropped before the red-team run finished. Check that the backend, sidecar, and Ollama are still running and try again.',
      { status: 0, code: 'STREAM_DROPPED', isNetworkError: true }
    );
  } finally {
    reader.releaseLock();
  }
}

export async function getHealth() {
  const response = await fetch(buildUrl('/api/health'));
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

export async function getReady() {
  const response = await fetch(buildUrl('/api/ready'));
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

/**
 * Stream POST /api/chat over SSE using fetch + ReadableStream.
 * Supports AbortController cancellation.
 * @param {{
 *   message: string,
 *   sessionId?: string | null,
 *   attachmentIds?: string[],
 *   options?: { demo?: boolean },
 *   signal?: AbortSignal,
 *   onStage?: (stageResult: any) => void,
 *   onResult?: (result: any) => void,
 *   onError?: (err: { code?: string, message?: string }) => void,
 * }} params
 */
export async function streamChat({
  message,
  sessionId,
  attachmentIds,
  options,
  signal,
  onStage,
  onResult,
  onError,
}) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  });
  const token = getStoredToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const body = { message };
  if (sessionId) body.sessionId = sessionId;
  if (Array.isArray(attachmentIds) && attachmentIds.length > 0) {
    body.attachmentIds = attachmentIds;
  }
  if (options && typeof options === 'object') {
    body.options = options;
  }

  let response;
  try {
    response = await fetch(buildUrl('/api/chat'), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'Unable to reach the Sentinel API. Check that the backend server is running and try again.',
      { status: 0, code: 'NETWORK_ERROR', isNetworkError: true }
    );
  }

  if (response.status === 401) {
    const payload = await response.json().catch(() => null);
    const err = parseApiError(401, payload, 'Your session has expired. Please sign in again.');
    handleUnauthorized(false, err.message);
    throw err;
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw parseApiError(response.status, payload);
  }

  if (!response.body) {
    throw new ApiError('Streaming response body is unavailable in this browser.', {
      status: response.status,
      code: 'STREAM_UNAVAILABLE',
    });
  }

  const parser = createSseParser(({ event, data }) => {
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      parsed = { message: data };
    }

    if (event === 'stage' && typeof onStage === 'function') {
      onStage(parsed);
    } else if (event === 'result' && typeof onResult === 'function') {
      onResult(parsed);
    } else if (event === 'error' && typeof onError === 'function') {
      onError(parsed);
    }
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    const remainder = decoder.decode();
    if (remainder) parser.feed(remainder);
    parser.end();
  } finally {
    reader.releaseLock();
  }
}
