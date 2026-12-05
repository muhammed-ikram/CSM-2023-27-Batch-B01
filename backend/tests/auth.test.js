import { Writable } from 'node:stream';
import jwt from 'jsonwebtoken';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import '../src/models/auditLog.js';
import '../src/models/dictionaryTerm.js';
import '../src/models/policy.js';
import { User } from '../src/models/user.js';
import { createPolicyService } from '../src/services/policy/index.js';
import { DEV_DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/services/seed/seedService.js';
import { findAuditEntries } from '../src/services/vault/audit.js';

const TEST_JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long!!';
let db;

function makeTestEnv(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    BCRYPT_ROUNDS: '4',
    LOGIN_RATE_LIMIT_MAX: '10',
    LOGIN_RATE_LIMIT_WINDOW_MINUTES: '15',
    CLIENT_ORIGIN: 'https://sentinel.vercel.app,http://localhost:5173',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

function makeTestApp(envOverrides = {}, loggerOverride) {
  const env = makeTestEnv(envOverrides);
  const policyService = createPolicyService({ ttlMs: 30_000 });
  const logger = loggerOverride || pino({ level: 'silent' });
  const app = createApp({ env, policyService, logger });
  return { app, env, policyService };
}

async function loginAs(app, email, password = DEV_DEFAULT_SEED_PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res;
}

beforeAll(async () => {
  db = await startMemoryDb(['User', 'Policy', 'DictionaryTerm', 'AuditLog']);
}, 120000);

afterAll(async () => db?.stop());

beforeEach(async () => {
  await db.clear();
  await seedDatabase({ env: makeTestEnv(), logger: pino({ level: 'silent' }) });
});

describe('POST /api/auth/login and password security', () => {
  it('returns token and public user on valid login, and identical 401 on wrong password, unknown email, and inactive user', async () => {
    const { app } = makeTestApp();

    const ok = await loginAs(app, 'admin@nimbus.example');
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.user).toEqual({
      id: expect.any(String),
      name: 'Ananya Iyer (Admin)',
      email: 'admin@nimbus.example',
      role: 'admin',
      department: 'all',
    });
    expect(ok.body.user.passwordHash).toBeUndefined();

    const wrongPass = await request(app)
      .post('/api/auth/login')
      .set('X-Request-Id', 'req-same')
      .send({ email: 'admin@nimbus.example', password: 'WrongPassword123' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .set('X-Request-Id', 'req-same')
      .send({ email: 'nobody@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });

    await User.updateOne({ email: 'intern.eng@nimbus.example' }, { $set: { active: false } });
    const inactive = await request(app)
      .post('/api/auth/login')
      .set('X-Request-Id', 'req-same')
      .send({ email: 'intern.eng@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });

    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(inactive.status).toBe(401);
    expect(wrongPass.body).toEqual(unknownEmail.body);
    expect(inactive.body).toEqual(unknownEmail.body);

    // Audit log checks
    const loginAudits = await findAuditEntries({ action: 'auth.login' });
    expect(loginAudits).toHaveLength(1);
    expect(loginAudits[0].actorId).toBe(ok.body.user.id);

    const failAudits = await findAuditEntries({ action: 'auth.login_failed' });
    expect(failAudits).toHaveLength(3);
    const failDump = JSON.stringify(failAudits);
    expect(failDump).not.toContain('nobody@nimbus.example');
    expect(failDump).not.toContain('WrongPassword123');
    expect(failDump).not.toContain(DEV_DEFAULT_SEED_PASSWORD);
    expect(failAudits[0].meta.emailHash).toMatch(/^[a-f0-9]{16}$/);
  });

  it('never exposes passwordHash in API responses or token payload, and stores distinct hashes for same password', async () => {
    const { app } = makeTestApp();
    const res = await loginAs(app, 'intern.eng@nimbus.example');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');

    const decoded = jwt.decode(res.body.token, { complete: true });
    expect(decoded.header.alg).toBe('HS256');
    expect(Object.keys(decoded.payload).sort()).toEqual(['exp', 'iat', 'sub']);
    expect(JSON.stringify(decoded)).not.toContain('passwordHash');

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(meRes.status).toBe(200);
    expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');

    const users = await User.find({}).select('+passwordHash').lean();
    const hashes = users.map((u) => u.passwordHash);
    expect(new Set(hashes).size).toBe(users.length);
  });
});

describe('JWT verification and live user checks', () => {
  it('rejects expired, tampered, alg:none, wrong secret, deactivated, and deleted users with 401', async () => {
    const { app, env } = makeTestApp();
    const loginRes = await loginAs(app, 'employee.eng@nimbus.example');
    const validToken = loginRes.body.token;
    const userId = loginRes.body.user.id;

    // Expired token
    const expired = jwt.sign({}, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: userId,
      expiresIn: -10,
    });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`)).status).toBe(401);

    // Tampered signature
    const parts = validToken.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tampered}`)).status).toBe(401);

    // alg: none token
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const nonePayload = Buffer.from(
      JSON.stringify({ sub: userId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString('base64url');
    const algNoneToken = `${noneHeader}.${nonePayload}.`;
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${algNoneToken}`)).status).toBe(401);

    // Wrong secret
    const wrongSecret = jwt.sign({}, 'different-secret-key-at-least-32-chars!!', {
      algorithm: 'HS256',
      subject: userId,
      expiresIn: '1h',
    });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${wrongSecret}`)).status).toBe(401);

    // Deactivated user
    await User.updateOne({ _id: userId }, { $set: { active: false } });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${validToken}`)).status).toBe(401);

    // Deleted user
    await User.deleteOne({ _id: userId });
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${validToken}`)).status).toBe(401);
  });
});

describe('Route authorization matrix (all 4 roles)', () => {
  it('enforces 401 unauthenticated, 403 non-admin on admin routes, and 200 for allowed roles', async () => {
    const { app } = makeTestApp();

    const tokens = {};
    for (const [role, email] of [
      ['intern', 'intern.eng@nimbus.example'],
      ['employee', 'employee.eng@nimbus.example'],
      ['manager', 'manager.eng@nimbus.example'],
      ['admin', 'admin@nimbus.example'],
    ]) {
      const res = await loginAs(app, email);
      expect(res.status).toBe(200);
      tokens[role] = res.body.token;
    }

    // /api/auth/me
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const expectedClassifications = {
      intern: ['Public'],
      employee: ['Public', 'Internal'],
      manager: ['Public', 'Internal', 'Confidential'],
      admin: ['Public', 'Internal', 'Confidential'],
    };
    for (const role of ['intern', 'employee', 'manager', 'admin']) {
      const me = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tokens[role]}`);
      expect(me.status).toBe(200);
      expect(me.body.user.role).toBe(role);
      expect(me.body.readableClassifications).toEqual(expectedClassifications[role]);
    }

    // Admin routes
    const policyRes = await request(app)
      .get('/api/admin/policy')
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(policyRes.status).toBe(200);
    const validPolicyPayload = policyRes.body.policy;

    const adminChecks = [
      (t) => request(app).get('/api/admin/policy').set(t ? { Authorization: `Bearer ${t}` } : {}),
      (t) =>
        request(app)
          .put('/api/admin/policy')
          .set(t ? { Authorization: `Bearer ${t}` } : {})
          .send(validPolicyPayload),
      (t) =>
        request(app).get('/api/admin/dictionary').set(t ? { Authorization: `Bearer ${t}` } : {}),
      (t) =>
        request(app)
          .post('/api/admin/dictionary')
          .set(t ? { Authorization: `Bearer ${t}` } : {})
          .send({ term: 'Project Falcon', type: 'PROJECT_CODE' }),
    ];

    for (const call of adminChecks) {
      expect((await call(null)).status).toBe(401);
      expect((await call(tokens.intern)).status).toBe(403);
      expect((await call(tokens.employee)).status).toBe(403);
      expect((await call(tokens.manager)).status).toBe(403);
    }

    // Admin succeeds on dictionary create + delete
    const created = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ term: 'Project Falcon', type: 'PROJECT_CODE' });
    expect(created.status).toBe(201);
    const termId = created.body.term.id;

    expect((await request(app).delete(`/api/admin/dictionary/${termId}`)).status).toBe(401);
    expect(
      (
        await request(app)
          .delete(`/api/admin/dictionary/${termId}`)
          .set('Authorization', `Bearer ${tokens.intern}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/admin/dictionary/${termId}`)
          .set('Authorization', `Bearer ${tokens.employee}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/admin/dictionary/${termId}`)
          .set('Authorization', `Bearer ${tokens.manager}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/admin/dictionary/${termId}`)
          .set('Authorization', `Bearer ${tokens.admin}`)
      ).status
    ).toBe(200);
  });
});

describe('Login rate limit, CORS, and log safety', () => {
  it('returns 429 with Retry-After after LOGIN_RATE_LIMIT_MAX attempts', async () => {
    const { app } = makeTestApp({ LOGIN_RATE_LIMIT_MAX: '3', LOGIN_RATE_LIMIT_WINDOW_MINUTES: '15' });
    for (let i = 0; i < 3; i += 1) {
      const res = await loginAs(app, 'admin@nimbus.example', 'wrong-pass');
      expect(res.status).toBe(401);
    }
    const blocked = await loginAs(app, 'admin@nimbus.example', 'wrong-pass');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('handles CORS preflight with Authorization for allowed origins and omits allow headers for disallowed origins', async () => {
    const { app } = makeTestApp({ CLIENT_ORIGIN: 'https://sentinel.vercel.app' });

    const allowed = await request(app)
      .options('/api/admin/policy')
      .set('Origin', 'https://sentinel.vercel.app')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'Authorization, Content-Type');
    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://sentinel.vercel.app');
    expect(allowed.headers['access-control-allow-headers'].toLowerCase()).toContain('authorization');

    const disallowed = await request(app)
      .options('/api/admin/policy')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'Authorization');
    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
    expect(disallowed.headers['access-control-allow-headers']).toBeUndefined();
  });

  it('never logs passwords, tokens, or password hashes during login, failed login, and policy update', async () => {
    const chunks = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const capturingLogger = pino(
      {
        level: 'trace',
        redact: {
          paths: ['req.headers.authorization', '*.password', '*.passwordHash', '*.token'],
          censor: '[REDACTED]',
        },
      },
      stream
    );

    const { app } = makeTestApp({}, capturingLogger);
    const adminDoc = await User.findOne({ email: 'admin@nimbus.example' }).select('+passwordHash').lean();

    const wrongPass = 'SuperSecretWrongPass#99';
    await loginAs(app, 'admin@nimbus.example', wrongPass);
    const ok = await loginAs(app, 'admin@nimbus.example', DEV_DEFAULT_SEED_PASSWORD);
    const token = ok.body.token;

    const getRes = await request(app)
      .get('/api/admin/policy')
      .set('Authorization', `Bearer ${token}`);
    const nextPolicy = structuredClone(getRes.body.policy);
    nextPolicy.sensitivity.threshold = 0.75;
    const putRes = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', `Bearer ${token}`)
      .send(nextPolicy);
    expect(putRes.status).toBe(200);

    const logs = chunks.join('');
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [DEV_DEFAULT_SEED_PASSWORD, wrongPass, token, adminDoc.passwordHash]) {
      expect(logs).not.toContain(secret);
    }
  });
});
