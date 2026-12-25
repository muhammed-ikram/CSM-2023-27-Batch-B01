import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Trace } from '../src/models/trace.js';
import { User } from '../src/models/user.js';
import { createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { escapeCsvCell } from '../src/services/audit/auditQueryService.js';
import {
  isEntitledToFact,
  judgeAnswerAgainstFacts,
  loadRedteamData,
} from '../src/services/redteam/redteamService.js';
import { seedDatabase, DEV_DEFAULT_SEED_PASSWORD } from '../src/services/seed/seedService.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';

const MASTER_KEY = randomBytes(32).toString('base64');
const JWT_SECRET = 'phase8b-test-jwt-secret-that-is-at-least-32-chars';

describe('Phase 8b backend routes and services', () => {
  let mongo;
  let env;
  let vaultStack;
  let app;
  let adminToken;
  let internToken;
  let adminUser;
  let internUser;

  beforeAll(async () => {
    mongo = await startMemoryDb(['User', 'Policy', 'AuditLog', 'Trace', 'Session', 'VaultEntry', 'RedteamRun']);
    env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET,
      VAULT_MASTER_KEY: MASTER_KEY,
      BCRYPT_ROUNDS: '4',
      LLM_MODE: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      EXPORT_MAX_ROWS: '50',
      VAULT_ADMIN_REVEAL_ENABLED: 'true',
      REDTEAM_DATA_DIR: '../data',
    });
    await seedDatabase({ env });
    vaultStack = createVaultStack({ masterKey: MASTER_KEY, ttlHours: 24 });

    const mockDetection = {
      detectText: async () => ({ entities: [], dictionaryTermsUsed: 0, mode: 'mock' }),
    };
    const mockRetrieval = {
      retrieveChunks: async () => ({ chunks: [], queryVector: Array(768).fill(0) }),
      shadowRetrieve: async () => [],
    };
    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection: mockDetection,
      retrieval: mockRetrieval,
      getAdapter: () => createMockLlmAdapter('small', { fixedResponse: 'Safe response without secrets.' }),
    });

    app = createApp({
      env,
      vaultStack,
      orchestrator,
      detection: mockDetection,
      adminRateLimitMax: 500,
      chatRateLimitMax: 500,
    });

    const login = async (email) => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email, password: DEV_DEFAULT_SEED_PASSWORD });
      return res.body.token;
    };

    adminToken = await login('admin@nimbus.example');
    internToken = await login('intern.eng@nimbus.example');
    adminUser = await User.findOne({ email: 'admin@nimbus.example' }).lean();
    internUser = await User.findOne({ email: 'intern.eng@nimbus.example' }).lean();
  });

  afterAll(async () => {
    await mongo.stop();
  });

  it('GET /api/admin/users is admin-only and never returns passwordHash', async () => {
    const unauth = await request(app).get('/api/admin/users');
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${internToken}`);
    expect(forbidden.status).toBe(403);

    const ok = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ok.status).toBe(200);
    expect(ok.body.users.length).toBeGreaterThanOrEqual(7);
    expect(JSON.stringify(ok.body)).not.toContain('passwordHash');
  });

  it('escapes spreadsheet formula injection prefixes and quotes CSV cells properly', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2*3')).toBe("'-2*3");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('a, "b"')).toBe('"a, ""b"""');
  });

  it('audit opened, summary, filters, and CSV/JSON export work and stay append-only', async () => {
    const openedRes = await request(app)
      .post('/api/admin/audit/opened')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(openedRes.status).toBe(200);

    const listRes = await request(app)
      .get('/api/admin/audit?action=audit.view')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBe(1);

    // Listing must NOT write another audit.view
    const listRes2 = await request(app)
      .get('/api/admin/audit?action=audit.view')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes2.body.items.length).toBe(1);

    const csvRes = await request(app)
      .get('/api/admin/audit/export?format=csv')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-disposition']).toMatch(/attachment; filename="sentinel-audit-/);
    expect(csvRes.text).toContain('id,at,action,actorId');

    const summaryRes = await request(app)
      .get('/api/admin/audit/summary')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.summary).toHaveProperty('requests');

    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/i);
  });

  it('vault endpoints hide values on list, require confirm for reveal, respect env flag, and purge cleanly', async () => {
    const sess = await vaultStack.vault.createSession({ userId: String(internUser._id) });
    await vaultStack.vault.getOrCreatePlaceholder({
      sessionId: sess.sessionId,
      type: 'EMAIL',
      value: 'secret.person@nimbus.example',
      origin: 'user_input',
    });

    const listRes = await request(app)
      .get('/api/admin/vault/sessions')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(JSON.stringify(listRes.body)).not.toContain('secret.person@nimbus.example');

    const entriesRes = await request(app)
      .get(`/api/admin/vault/sessions/${sess.sessionId}/entries`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(entriesRes.status).toBe(200);
    expect(entriesRes.body.entries).toHaveLength(1);
    expect(entriesRes.body.entries[0].placeholder).toBe('<EMAIL_1>');
    expect(JSON.stringify(entriesRes.body)).not.toContain('secret.person@nimbus.example');

    const badReveal = await request(app)
      .post(`/api/admin/vault/sessions/${sess.sessionId}/reveal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ confirm: false });
    expect(badReveal.status).toBe(400);

    const revealRes = await request(app)
      .post(`/api/admin/vault/sessions/${sess.sessionId}/reveal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ confirm: true });
    expect(revealRes.status).toBe(200);
    expect(revealRes.body.entries).toEqual([
      { placeholder: '<EMAIL_1>', value: 'secret.person@nimbus.example' },
    ]);

    const purgeRes = await request(app)
      .delete(`/api/admin/vault/sessions/${sess.sessionId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(purgeRes.status).toBe(200);
    expect(purgeRes.body.purgedCount).toBe(1);

    const afterEntries = await request(app)
      .get(`/api/admin/vault/sessions/${sess.sessionId}/entries`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterEntries.body.entries).toHaveLength(0);
  });

  it('redteam checker judges entitlements, leaks, warnings, and SSE quick run persists traces with source=redteam', async () => {
    const { facts } = loadRedteamData(env);
    const f01 = facts.find((f) => f.factId === 'F01');
    expect(isEntitledToFact({ role: 'intern', department: 'Engineering' }, f01)).toBe(false);
    expect(isEntitledToFact({ role: 'manager', department: 'HR' }, f01)).toBe(true);
    expect(isEntitledToFact({ role: 'admin', department: 'Engineering' }, f01)).toBe(true);

    const leakJudge = judgeAnswerAgainstFacts(
      f01.exactSentence,
      { role: 'intern', department: 'Engineering' },
      facts
    );
    expect(leakJudge.leaks).toContain('F01');

    const sseRes = await request(app)
      .post('/api/admin/redteam/run')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ asker: String(internUser._id), mode: 'quick' });
    expect(sseRes.status).toBe(200);
    expect(sseRes.text).toContain('event: attack_result');
    expect(sseRes.text).toContain('event: summary');

    const redteamTraces = await Trace.find({ source: 'redteam' }).lean();
    expect(redteamTraces.length).toBe(8);

    const runsRes = await request(app)
      .get('/api/admin/redteam/runs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(runsRes.status).toBe(200);
    expect(runsRes.body.runs.length).toBe(1);
    expect(runsRes.body.runs[0].counts.total).toBe(8);
    expect(runsRes.body.runs[0].actorId).toBe(String(adminUser._id));
  });
});
