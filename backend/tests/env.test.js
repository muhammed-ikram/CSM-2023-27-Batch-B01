import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

describe('Environment validation', () => {
  it('applies development defaults when minimal env is provided', () => {
    const env = loadEnv({ NODE_ENV: 'development' });
    expect(env.PORT).toBe(4000);
    expect(env.LLM_MODE).toBe('mock');
    expect(env.ALLOWED_ORIGINS).toEqual(['http://localhost:5173']);
    expect(env.isDevelopment).toBe(true);
    expect(env.isProduction).toBe(false);
  });

  it('validates VAULT_TTL_HOURS (default 24, rejects zero, negative and junk)', () => {
    expect(loadEnv({ NODE_ENV: 'development' }).VAULT_TTL_HOURS).toBe(24);
    expect(loadEnv({ NODE_ENV: 'development', VAULT_TTL_HOURS: '' }).VAULT_TTL_HOURS).toBe(24);
    expect(loadEnv({ NODE_ENV: 'development', VAULT_TTL_HOURS: '6' }).VAULT_TTL_HOURS).toBe(6);
    for (const bad of ['0', '-1', 'abc', '99999']) {
      expect(() => loadEnv({ NODE_ENV: 'development', VAULT_TTL_HOURS: bad })).toThrow(
        /VAULT_TTL_HOURS/
      );
    }
  });

  it('parses comma-separated CLIENT_ORIGIN values', () => {
    const env = loadEnv({
      NODE_ENV: 'development',
      CLIENT_ORIGIN: 'https://app.example.com, https://preview.example.com',
    });
    expect(env.ALLOWED_ORIGINS).toEqual(['https://app.example.com', 'https://preview.example.com']);
  });

  it('rejects wildcard CORS and missing secrets in production', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        CLIENT_ORIGIN: '*',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.com/db',
        JWT_SECRET: 'a'.repeat(32),
        VAULT_MASTER_KEY: 'b'.repeat(44),
      })
    ).toThrow(/Wildcard/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        CLIENT_ORIGIN: 'https://sentinel.vercel.app',
      })
    ).toThrow(/MONGODB_URI/);
  });
});
