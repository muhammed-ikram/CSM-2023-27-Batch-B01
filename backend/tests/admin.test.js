import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import '../src/models/auditLog.js';
import '../src/models/dictionaryTerm.js';
import '../src/models/policy.js';
import '../src/models/user.js';
import { getActiveDictionaryTerms } from '../src/services/dictionary/dictionaryService.js';
import { createPolicyService } from '../src/services/policy/index.js';
import { DEV_DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/services/seed/seedService.js';
import { findAuditEntries } from '../src/services/vault/audit.js';

const TEST_JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long!!';
let db;
let app;
let adminToken;

function makeTestEnv() {
  return loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    BCRYPT_ROUNDS: '4',
    LOG_LEVEL: 'silent',
  });
}

beforeAll(async () => {
  db = await startMemoryDb(['User', 'Policy', 'DictionaryTerm', 'AuditLog']);
}, 120000);

afterAll(async () => db?.stop());

beforeEach(async () => {
  await db.clear();
  const env = makeTestEnv();
  const silent = pino({ level: 'silent' });
  await seedDatabase({ env, logger: silent });
  app = createApp({ env, policyService: createPolicyService({ ttlMs: 30_000 }), logger: silent });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });
  adminToken = login.body.token;
});

describe('Admin policy routes', () => {
  it('applies valid policy updates immediately, increments version, and writes audit log', async () => {
    const get1 = await request(app)
      .get('/api/admin/policy')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(get1.status).toBe(200);
    expect(get1.body.policy.version).toBe(1);

    const updatedPayload = structuredClone(get1.body.policy);
    updatedPayload.entityVisibility.contact.intern = 'redact';
    updatedPayload.routing.thresholds = { small: 0.3, medium: 0.65 };

    const putRes = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(updatedPayload);
    expect(putRes.status).toBe(200);
    expect(putRes.body.policy.version).toBe(2);
    expect(putRes.body.policy.entityVisibility.contact.intern).toBe('redact');

    const get2 = await request(app)
      .get('/api/admin/policy')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(get2.body.policy.version).toBe(2);
    expect(get2.body.policy.routing.thresholds).toEqual({ small: 0.3, medium: 0.65 });

    const audits = await findAuditEntries({ action: 'policy.update' });
    expect(audits).toHaveLength(1);
    expect(audits[0].meta.changedPaths).toEqual([
      'entityVisibility.contact.intern',
      'routing.thresholds.medium',
      'routing.thresholds.small',
    ]);
  });

  it('rejects invalid policy updates with 400 and changes nothing', async () => {
    const base = (
      await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${adminToken}`)
    ).body.policy;

    const bad = structuredClone(base);
    bad.roles.admin.clearance = 0;

    const res = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(bad);
    expect(res.status).toBe(400);

    const after = (
      await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${adminToken}`)
    ).body.policy;
    expect(after.version).toBe(1);
    expect(after.roles.admin.clearance).toBe(2);
  });
});

describe('Admin dictionary routes', () => {
  it('supports add, case-insensitive duplicate 409, invalid type 400, delete, and getActiveDictionaryTerms', async () => {
    const add1 = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term: 'Project Falcon', type: 'PROJECT_CODE' });
    expect(add1.status).toBe(201);
    expect(add1.body.term).toMatchObject({ term: 'Project Falcon', type: 'PROJECT_CODE', active: true });

    // Case-insensitive duplicate -> 409
    const dup = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term: 'project falcon', type: 'PROJECT_CODE' });
    expect(dup.status).toBe(409);

    // Invalid type -> 400
    const badType = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term: 'Acme Corp', type: 'client_name' });
    expect(badType.status).toBe(400);

    // Too short term -> 400
    const shortTerm = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term: 'A', type: 'CLIENT' });
    expect(shortTerm.status).toBe(400);

    // Add second term
    const add2 = await request(app)
      .post('/api/admin/dictionary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ term: 'Orion Health', type: 'CLIENT' });
    expect(add2.status).toBe(201);

    // Sidecar format helper
    expect(await getActiveDictionaryTerms()).toEqual([
      { term: 'Orion Health', type: 'CLIENT' },
      { term: 'Project Falcon', type: 'PROJECT_CODE' },
    ]);

    // Delete first term
    const del = await request(app)
      .delete(`/api/admin/dictionary/${add1.body.term.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ deleted: true, id: add1.body.term.id });

    expect(await getActiveDictionaryTerms()).toEqual([{ term: 'Orion Health', type: 'CLIENT' }]);
  });
});
