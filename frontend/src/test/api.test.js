import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  TOKEN_STORAGE_KEY,
  clearStoredToken,
  getStoredToken,
  me,
  setStoredToken,
  setUnauthorizedHandler,
} from '../lib/api';

describe('API client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearStoredToken();
    setUnauthorizedHandler(null);
  });

  it('attaches Authorization Bearer header from sessionStorage', async () => {
    setStoredToken('session-jwt-value');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ user: { id: '1', role: 'employee' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const data = await me();
    expect(data.user.role).toBe('employee');

    const [, init] = fetchSpy.mock.calls[0];
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer session-jwt-value');
    expect(window.sessionStorage.getItem(TOKEN_STORAGE_KEY)).toBe('session-jwt-value');
  });

  it('clears sessionStorage and invokes unauthorized handler on 401', async () => {
    setStoredToken('expired-jwt-value');
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'INVALID_TOKEN', message: 'Token expired' } }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await expect(me()).rejects.toThrow(ApiError);
    expect(getStoredToken()).toBeNull();
    expect(onUnauth).toHaveBeenCalledWith('Token expired');
  });

  it('wraps network failures in a typed ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(me()).rejects.toMatchObject({
      name: 'ApiError',
      code: 'NETWORK_ERROR',
      isNetworkError: true,
    });
  });
});
