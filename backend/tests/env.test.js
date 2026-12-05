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

  it('validates Phase 3 auth, rate-limit, policy-cache and seed env vars', () => {
    const def = loadEnv({ NODE_ENV: 'development' });
    expect(def.JWT_EXPIRES_IN).toBe('8h');
    expect(def.BCRYPT_ROUNDS).toBe(12);
    expect(def.LOGIN_RATE_LIMIT_MAX).toBe(10);
    expect(def.LOGIN_RATE_LIMIT_WINDOW_MINUTES).toBe(15);
    expect(def.POLICY_CACHE_TTL_SECONDS).toBe(30);
    expect(def.ALLOW_SEED).toBe(false);

    const custom = loadEnv({
      NODE_ENV: 'development',
      JWT_EXPIRES_IN: '2h',
      BCRYPT_ROUNDS: '4',
      LOGIN_RATE_LIMIT_MAX: '5',
      LOGIN_RATE_LIMIT_WINDOW_MINUTES: '10',
      POLICY_CACHE_TTL_SECONDS: '60',
      ALLOW_SEED: 'true',
    });
    expect(custom.JWT_EXPIRES_IN).toBe('2h');
    expect(custom.BCRYPT_ROUNDS).toBe(4);
    expect(custom.LOGIN_RATE_LIMIT_MAX).toBe(5);
    expect(custom.LOGIN_RATE_LIMIT_WINDOW_MINUTES).toBe(10);
    expect(custom.POLICY_CACHE_TTL_SECONDS).toBe(60);
    expect(custom.ALLOW_SEED).toBe(true);

    expect(() => loadEnv({ NODE_ENV: 'development', BCRYPT_ROUNDS: '2' })).toThrow(/BCRYPT_ROUNDS/);
    expect(() => loadEnv({ NODE_ENV: 'development', LOGIN_RATE_LIMIT_MAX: '0' })).toThrow(
      /LOGIN_RATE_LIMIT_MAX/
    );
    expect(() => loadEnv({ NODE_ENV: 'development', POLICY_CACHE_TTL_SECONDS: '-5' })).toThrow(
      /POLICY_CACHE_TTL_SECONDS/
    );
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
