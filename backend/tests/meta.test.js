import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { seedDatabase, DEV_DEFAULT_SEED_PASSWORD } from '../src/services/seed/seedService.js';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';

describe('GET /api/meta', () => {
  let mongo;

  beforeAll(async () => {
    mongo = await startMemoryDb(['User', 'Policy', 'AuditLog']);
    const seedEnv = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'meta-test-jwt-secret-that-is-32-chars-long',
      BCRYPT_ROUNDS: '4',
    });
    await seedDatabase({ env: seedEnv });
  });

  afterAll(async () => {
    await mongo.stop();
  });

  it('returns 401 when unauthenticated', async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'meta-test-jwt-secret-that-is-32-chars-long',
      LLM_MODE: 'mock',
      EMBEDDING_PROVIDER: 'mock',
    });
    const app = createApp({ env });

    const res = await request(app).get('/api/meta');
    expect(res.status).toBe(401);
  });

  it('returns runtime metadata for any authenticated role without leaking secrets', async () => {
    const fakeSecretKey = 'SUPER_SECRET_GEMINI_KEY_12345';
    const fakeSpaceToken = 'SUPER_SECRET_HF_TOKEN_98765';
    const env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'meta-test-jwt-secret-that-is-32-chars-long',
      LLM_MODE: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      EMBEDDING_DIM: '768',
      GEMINI_API_KEY: fakeSecretKey,
      HF_SPACE_TOKEN: fakeSpaceToken,
      CHAT_MAX_MESSAGE_CHARS: '8000',
    });
    const app = createApp({ env });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'intern.eng@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });
    expect(loginRes.status).toBe(200);
    const { token } = loginRes.body;

    const res = await request(app)
      .get('/api/meta')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.llmMode).toBe('mock');
    expect(res.body.embedding).toEqual({
      provider: 'mock',
      model: 'mock',
      dim: 768,
    });
    expect(res.body.tiers).toEqual([
      { tier: 'small', provider: 'mock', model: 'mock-small', selfHosted: true },
      { tier: 'medium', provider: 'mock', model: 'mock-medium', selfHosted: false },
      { tier: 'large', provider: 'mock', model: 'mock-large', selfHosted: false },
    ]);
    expect(res.body.limits).toEqual({
      maxMessageChars: 8000,
      maxAttachments: 3,
      maxAttachmentChars: 20000,
      maxUploadMb: 15,
      allowedExtensions: ['pdf', 'docx', 'pptx', 'xlsx', 'csv', 'txt', 'md', 'json', 'html', 'htm'],
      exportMaxRows: 5000,
    });
    expect(res.body.features).toEqual({
      vaultAdminRevealEnabled: true,
    });

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(fakeSecretKey);
    expect(serialized).not.toContain(fakeSpaceToken);
    expect(serialized).not.toContain('meta-test-jwt-secret');
  });

  it('reports live tier configuration accurately without secrets', async () => {
    const fakeSecretKey = 'LIVE_SECRET_GEMINI_KEY_ABC';
    const env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'meta-test-jwt-secret-that-is-32-chars-long',
      LLM_MODE: 'live',
      SMALL_TIER_PROVIDER: 'hfspace',
      MODEL_SMALL: 'qwen2.5:1.5b',
      EMBEDDING_PROVIDER: 'gemini',
      EMBEDDING_MODEL: 'gemini-embedding-001',
      EMBEDDING_DIM: '768',
      GEMINI_API_KEY: fakeSecretKey,
    });
    const app = createApp({ env });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });
    expect(loginRes.status).toBe(200);

    const res = await request(app)
      .get('/api/meta')
      .set('Authorization', `Bearer ${loginRes.body.token}`);

    expect(res.status).toBe(200);
    expect(res.body.llmMode).toBe('live');
    expect(res.body.embedding).toEqual({
      provider: 'gemini',
      model: 'gemini-embedding-001',
      dim: 768,
    });
    expect(res.body.tiers).toEqual([
      { tier: 'small', provider: 'hfspace', model: 'qwen2.5:1.5b', selfHosted: true },
      { tier: 'medium', provider: 'gemini', model: 'gemini-3.5-flash-lite', selfHosted: false },
      { tier: 'large', provider: 'gemini', model: 'gemini-3.7-flash', selfHosted: false },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(fakeSecretKey);
  });
});
