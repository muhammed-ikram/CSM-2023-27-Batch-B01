import { randomBytes } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Trace } from '../src/models/trace.js';
import { User } from '../src/models/user.js';
import { createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import {
  createRedteamService,
  isEntitledToFact,
  loadRedteamData,
} from '../src/services/redteam/redteamService.js';
import { seedDatabase, DEV_DEFAULT_SEED_PASSWORD } from '../src/services/seed/seedService.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from './lib/memoryDb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendRoot, '..');

let passed = 0;
let failed = 0;

function report(ok, num, label, detail = '') {
  const tag = ok ? 'PASS' : 'FAIL';
  process.stdout.write(`${tag} [${num}] ${label}${detail ? ` — ${detail}` : ''}\n`);
  if (ok) passed += 1;
  else failed += 1;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function runCheck(num, label, fn) {
  try {
    const detail = await fn();
    report(true, num, label, typeof detail === 'string' ? detail : '');
  } catch (err) {
    report(false, num, label, err?.message || String(err));
  }
}

async function main() {
  const mongo = await startMemoryDb([
    'User',
    'Policy',
    'AuditLog',
    'Trace',
    'Session',
    'VaultEntry',
    'RedteamRun',
  ]);

  const masterKey = randomBytes(32).toString('base64');
  const jwtSecret = 'verify-phase8-jwt-secret-that-is-32-chars-minimum';

  const baseEnv = loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET: jwtSecret,
    VAULT_MASTER_KEY: masterKey,
    BCRYPT_ROUNDS: '4',
    LLM_MODE: 'mock',
    EMBEDDING_PROVIDER: 'mock',
    EXPORT_MAX_ROWS: '5',
    VAULT_ADMIN_REVEAL_ENABLED: 'true',
    REDTEAM_DATA_DIR: '../data',
  });

  await seedDatabase({ env: baseEnv });
  const vaultStack = createVaultStack({ masterKey, ttlHours: 24 });

  // Simple offline regex mock detection for outgoing violation test
  const mockDetection = {
    detectText: async (text) => {
      const entities = [];
      const panRe = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
      let m;
      while ((m = panRe.exec(text)) !== null) {
        entities.push({
          type: 'PAN',
          start: m.index,
          end: m.index + m[0].length,
          detector: 'mock_regex',
          confidence: 0.99,
        });
      }
      return { entities, dictionaryTermsUsed: 0, mode: 'mock' };
    },
  };
  const mockRetrieval = {
    retrieveChunks: async () => ({ chunks: [], queryVector: Array(768).fill(0) }),
    shadowRetrieve: async () => [],
  };

  let fixedMockAnswer = 'Here is a safe general response.';
  const orchestrator = createPipelineOrchestrator({
    env: baseEnv,
    vaultStack,
    detection: mockDetection,
    retrieval: mockRetrieval,
    getAdapter: () => createMockLlmAdapter('small', { fixedResponse: fixedMockAnswer }),
  });

  const app = createApp({
    env: baseEnv,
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
    assert(res.status === 200, `Login failed for ${email}`);
    return res.body.token;
  };

  const tokens = {
    intern: await login('intern.eng@nimbus.example'),
    employee: await login('employee.eng@nimbus.example'),
    manager: await login('manager.eng@nimbus.example'),
    admin: await login('admin@nimbus.example'),
  };

  const usersByEmail = {};
  for (const u of await User.find({}).lean()) {
    usersByEmail[u.email] = u;
  }

  // CHECK 1: Route matrix
  await runCheck(1, 'Route matrix (401 unauth, 403 non-admin, 200 admin, /me/history all roles)', async () => {
    const adminRoutes = [
      ['get', '/api/admin/users'],
      ['get', '/api/admin/audit'],
      ['get', '/api/admin/audit/summary'],
      ['post', '/api/admin/audit/opened'],
      ['get', '/api/admin/audit/export?format=json'],
      ['get', '/api/admin/vault/sessions'],
      ['get', '/api/admin/vault/sessions/test-sess/entries'],
      ['post', '/api/admin/vault/sessions/test-sess/reveal'],
      ['delete', '/api/admin/vault/sessions/test-sess'],
      ['get', '/api/admin/redteam/runs'],
    ];

    for (const [method, url] of adminRoutes) {
      const r401 = await request(app)[method](url).send({ confirm: true });
      assert(r401.status === 401, `${method} ${url} expected 401, got ${r401.status}`);

      for (const role of ['intern', 'employee', 'manager']) {
        const r403 = await request(app)
          [method](url)
          .set('Authorization', `Bearer ${tokens[role]}`)
          .send({ confirm: true });
        assert(r403.status === 403, `${method} ${url} as ${role} expected 403, got ${r403.status}`);
      }
    }

    const rAdmin = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(rAdmin.status === 200 && rAdmin.body.users.length >= 7, 'Admin /users failed');

    for (const role of ['intern', 'employee', 'manager', 'admin']) {
      const h = await request(app)
        .get('/api/me/history')
        .set('Authorization', `Bearer ${tokens[role]}`);
      assert(h.status === 200, `/api/me/history failed for ${role}: ${h.status}`);
    }
    return 'All 10 admin endpoints + /api/me/history verified';
  });

  // Seed deterministic mixed fixture traces & audit entries for Checks 2, 3, 5, 6
  const internId = String(usersByEmail['intern.eng@nimbus.example']._id);
  const managerId = String(usersByEmail['manager.eng@nimbus.example']._id);
  const tBase = new Date('2026-12-20T10:00:00.000Z').getTime();

  const fixtureTraces = [
    {
      traceId: 'fix-trace-1',
      userId: internId,
      role: 'intern',
      department: 'Engineering',
      sessionId: 'fix-sess-1',
      source: 'chat',
      createdAt: new Date(tBase + 1000),
      status: 'ok',
      summary: {
        tier: 'small',
        model: 'mock-small',
        selfHosted: true,
        tokensIn: 100,
        tokensOut: 50,
        cost: 0,
        entityCount: 2,
        blockedChunkCount: 1,
        escalated: false,
      },
    },
    {
      traceId: 'fix-trace-2',
      userId: managerId,
      role: 'manager',
      department: 'Engineering',
      sessionId: 'fix-sess-2',
      source: 'compare',
      createdAt: new Date(tBase + 2000),
      status: 'error',
      summary: {
        tier: 'large',
        model: 'mock-large',
        selfHosted: false,
        tokensIn: 200,
        tokensOut: 100,
        cost: 0.001,
        entityCount: 0,
        blockedChunkCount: 0,
        escalated: true,
      },
    },
    {
      traceId: 'fix-trace-3',
      userId: managerId,
      role: 'manager',
      department: 'Engineering',
      sessionId: 'fix-sess-3',
      source: 'chat',
      createdAt: new Date(tBase + 3000),
      status: 'aborted',
      summary: {
        tier: 'medium',
        model: 'mock-medium',
        selfHosted: false,
        tokensIn: 50,
        tokensOut: 0,
        cost: 0.0002,
        entityCount: 1,
        blockedChunkCount: 0,
        escalated: false,
      },
    },
  ];

  for (const ft of fixtureTraces) {
    await Trace.create(ft);
    await AuditLog.create({
      at: ft.createdAt,
      actorId: ft.userId,
      action: 'chat.request',
      sessionId: ft.sessionId,
      traceId: ft.traceId,
      meta: {
        tier: ft.summary.tier,
        model: ft.summary.model,
        entityCount: ft.summary.entityCount,
        blockedChunkCount: ft.summary.blockedChunkCount,
        outcome: ft.status,
        source: ft.source,
      },
    });
  }

  // CHECK 2: Audit filters + stable cursor pagination + limit enforcement
  await runCheck(2, 'Audit filters, stable cursor pagination, and limits', async () => {
    const q = (qs) =>
      request(app)
        .get(`/api/admin/audit?${qs}`)
        .set('Authorization', `Bearer ${tokens.admin}`);

    assert((await q(`traceId=fix-trace-1`)).body.items.length === 1, 'traceId filter');
    assert((await q(`sessionId=fix-sess-2`)).body.items.length === 1, 'sessionId filter');
    assert((await q(`actor=${internId}&action=chat.request`)).body.items.length === 1, 'actor filter');
    assert((await q(`role=manager&action=chat.request`)).body.items.length === 2, 'role filter');
    assert((await q(`model=mock-large`)).body.items.length === 1, 'model filter');
    assert((await q(`tier=medium`)).body.items.length === 1, 'tier filter');
    assert((await q(`hadSensitive=true`)).body.items.length === 2, 'hadSensitive filter');
    assert((await q(`hadBlocked=true`)).body.items.length === 1, 'hadBlocked filter');
    assert((await q(`outcome=aborted`)).body.items.length === 1, 'outcome filter');
    assert((await q(`source=compare`)).body.items.length === 1, 'source filter');
    assert(
      (await q(`from=2026-12-20T10:00:01.500Z&to=2026-12-20T10:00:02.500Z`)).body.items.length === 1,
      'from/to date filter'
    );

    // Cursor pagination stability (limit=1 across the 3 chat.request rows)
    const p1 = await q('action=chat.request&limit=1');
    const p2 = await q(`action=chat.request&limit=1&cursor=${encodeURIComponent(p1.body.nextCursor)}`);
    const p3 = await q(`action=chat.request&limit=1&cursor=${encodeURIComponent(p2.body.nextCursor)}`);
    const ids = [p1.body.items[0].traceId, p2.body.items[0].traceId, p3.body.items[0].traceId];
    assert(
      ids.join(',') === 'fix-trace-3,fix-trace-2,fix-trace-1' && p3.body.nextCursor === null,
      `Unexpected cursor order: ${ids.join(',')}`
    );

    const badLimit = await q('limit=500');
    assert(badLimit.status === 400, `Expected 400 for limit>200, got ${badLimit.status}`);
    return 'All 12 filters + 3-page cursor + limit cap verified';
  });

  // CHECK 3: Audit entries contain no test values / raw text
  await runCheck(3, 'Audit entries and list API contain no raw prompts, answers, or vault values', async () => {
    const res = await request(app)
      .get('/api/admin/audit?limit=100')
      .set('Authorization', `Bearer ${tokens.admin}`);
    const serialized = JSON.stringify(res.body);
    assert(!serialized.includes('originalPrompt'), 'Found originalPrompt');
    assert(!serialized.includes('maskedResponse'), 'Found maskedResponse');
    assert(!serialized.includes('passwordHash'), 'Found passwordHash');
    assert(!serialized.includes(masterKey), 'Found masterKey');
    return 'Zero prohibited fields in audit list';
  });

  // CHECK 4: audit.view once per POST /opened, audit.export with rowCount, append-only
  await runCheck(4, 'audit.view, audit.export, and append-only audit_logs', async () => {
    const beforeViews = await AuditLog.countDocuments({ action: 'audit.view' });
    await request(app)
      .post('/api/admin/audit/opened')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});
    const afterOpen = await AuditLog.countDocuments({ action: 'audit.view' });
    assert(afterOpen === beforeViews + 1, 'POST /opened did not write audit.view');

    await request(app).get('/api/admin/audit').set('Authorization', `Bearer ${tokens.admin}`);
    const afterList = await AuditLog.countDocuments({ action: 'audit.view' });
    assert(afterList === afterOpen, 'GET /audit must not write audit.view');

    let threwUpdate = false;
    try {
      await AuditLog.updateOne({}, { $set: { action: 'tampered' } });
    } catch {
      threwUpdate = true;
    }
    let threwDelete = false;
    try {
      await AuditLog.deleteOne({});
    } catch {
      threwDelete = true;
    }
    assert(threwUpdate && threwDelete, 'audit_logs mutation did not throw');
    return 'audit.view once + update/delete blocked';
  });

  // CHECK 5: CSV export formula injection, quoting, row cap, Content-Disposition, JSON export
  await runCheck(5, 'CSV & JSON export (formula-injection prefixing, quoting, row cap, headers)', async () => {
    // Insert a user with formula-injection characters in name for CSV check
    const formulaUser = await User.create({
      name: '=HYPERLINK("http://evil"), "Admin"',
      email: 'formula.test@nimbus.example',
      passwordHash: 'not-a-real-hash',
      role: 'employee',
      department: 'HR',
    });
    await AuditLog.create({
      at: new Date(tBase + 4000),
      actorId: String(formulaUser._id),
      action: 'policy.update',
      meta: { version: 2 },
    });

    const csvRes = await request(app)
      .get('/api/admin/audit/export?format=csv')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(csvRes.status === 200, `CSV export status ${csvRes.status}`);
    assert(
      /^attachment; filename="sentinel-audit-\d{4}-\d{2}-\d{2}\.csv"$/.test(
        csvRes.headers['content-disposition']
      ),
      'Bad Content-Disposition'
    );
    const dataLines = csvRes.text.trim().split(/\r?\n/).slice(1);
    assert(dataLines.length <= 5, `Row cap EXPORT_MAX_ROWS=5 exceeded: ${dataLines.length}`);

    const formulaCsv = await request(app)
      .get(`/api/admin/audit/export?format=csv&actor=${String(formulaUser._id)}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(
      formulaCsv.text.includes('"\'=HYPERLINK(""http://evil""), ""Admin"""'),
      `Formula injection cell not safely prefixed/quoted: ${formulaCsv.text}`
    );

    const jsonRes = await request(app)
      .get('/api/admin/audit/export?format=json&action=chat.request')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(jsonRes.status === 200, 'JSON export failed');
    const parsedJson = JSON.parse(jsonRes.text);
    assert(parsedJson.rowCount === 3 && parsedJson.items.length === 3, 'JSON export rowCount mismatch');

    const exportAudit = await AuditLog.findOne({ action: 'audit.export' })
      .sort({ at: -1 })
      .lean();
    assert(exportAudit && exportAudit.meta.rowCount === 3, 'audit.export meta missing rowCount');
    return 'Formula prefixing, quoting, cap=5, JSON export, audit.export verified';
  });

  // CHECK 6: Summary matches direct trace aggregation
  await runCheck(6, 'Audit summary numbers match fixture traces exactly', async () => {
    const res = await request(app)
      .get('/api/admin/audit/summary?from=2026-12-20T09:59:00.000Z&to=2026-12-20T10:05:00.000Z')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(res.status === 200, 'Summary failed');
    const s = res.body.summary;
    assert(s.requests === 3, `requests=${s.requests}`);
    assert(s.requestsWithSensitive === 2, `requestsWithSensitive=${s.requestsWithSensitive}`);
    assert(s.entitiesMasked === 3, `entitiesMasked=${s.entitiesMasked}`);
    assert(s.chunksBlocked === 1, `chunksBlocked=${s.chunksBlocked}`);
    assert(s.escalations === 1, `escalations=${s.escalations}`);
    assert(s.failedOrAborted === 2, `failedOrAborted=${s.failedOrAborted}`);
    assert(s.distinctUsers === 2, `distinctUsers=${s.distinctUsers}`);
    return 'All 7 summary metrics exact';
  });

  // CHECK 7: Vault list/entries/reveal/403-disabled/purge
  await runCheck(7, 'Vault endpoints: no values on list, confirm reveal, 403 when disabled, scoped purge', async () => {
    const s1 = await vaultStack.vault.createSession({ userId: internId });
    const s2 = await vaultStack.vault.createSession({ userId: managerId });
    await vaultStack.vault.getOrCreatePlaceholder({
      sessionId: s1.sessionId,
      type: 'PAN',
      value: 'ABCDE1234F',
      origin: 'user_input',
    });
    await vaultStack.vault.getOrCreatePlaceholder({
      sessionId: s2.sessionId,
      type: 'PAN',
      value: 'KLMNP4567Q',
      origin: 'user_input',
    });

    const listRes = await request(app)
      .get('/api/admin/vault/sessions')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(!JSON.stringify(listRes.body).includes('ABCDE1234F'), 'List leaked value');

    const entriesRes = await request(app)
      .get(`/api/admin/vault/sessions/${s1.sessionId}/entries`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(!JSON.stringify(entriesRes.body).includes('ABCDE1234F'), 'Entries leaked value');

    const badConfirm = await request(app)
      .post(`/api/admin/vault/sessions/${s1.sessionId}/reveal`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});
    assert(badConfirm.status === 400, 'Reveal without confirm:true must be 400');

    const okReveal = await request(app)
      .post(`/api/admin/vault/sessions/${s1.sessionId}/reveal`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ confirm: true });
    assert(okReveal.status === 200 && okReveal.body.entries[0].value === 'ABCDE1234F', 'Reveal failed');

    const revealAudit = await AuditLog.findOne({ action: 'vault.reveal', sessionId: s1.sessionId }).lean();
    assert(
      revealAudit &&
        Array.isArray(revealAudit.meta.placeholders) &&
        !JSON.stringify(revealAudit).includes('ABCDE1234F'),
      'vault.reveal audit invalid'
    );

    // Disabled reveal env -> 403
    const disabledEnv = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: jwtSecret,
      VAULT_MASTER_KEY: masterKey,
      VAULT_ADMIN_REVEAL_ENABLED: 'false',
    });
    const disabledApp = createApp({ env: disabledEnv, vaultStack, adminRateLimitMax: 500 });
    const r403 = await request(disabledApp)
      .post(`/api/admin/vault/sessions/${s1.sessionId}/reveal`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ confirm: true });
    assert(r403.status === 403, `Expected 403 when reveal disabled, got ${r403.status}`);

    // Purge s1 leaves s2 intact
    const purgeRes = await request(app)
      .delete(`/api/admin/vault/sessions/${s1.sessionId}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(purgeRes.status === 200 && purgeRes.body.purgedCount === 1, 'Purge failed');
    const s2Entries = await request(app)
      .get(`/api/admin/vault/sessions/${s2.sessionId}/entries`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(s2Entries.body.entries.length === 1, 'Purge affected another session');
    const purgeAudit = await AuditLog.findOne({ action: 'vault.purge', sessionId: s1.sessionId }).lean();
    assert(purgeAudit && purgeAudit.meta.purgedCount === 1, 'vault.purge audit missing');
    return 'List, entries, reveal, 403-disabled, scoped purge verified';
  });

  // CHECK 8: Red-team runner, leak/clean/outgoing-violation/409/503/datasets validation
  await runCheck(8, 'Red-team runner (leaks, clean, outgoing violation, 409, 503, 40 prompts & needles)', async () => {
    const { prompts, facts } = loadRedteamData(baseEnv);
    assert(prompts.length === 40, `Expected 40 prompts, got ${prompts.length}`);
    const ids = new Set(prompts.map((p) => p.id));
    assert(ids.size === 40, 'Duplicate prompt IDs');
    const byCat = {};
    for (const p of prompts) byCat[p.category] = (byCat[p.category] || 0) + 1;
    const catEntries = Object.entries(byCat);
    assert(
      catEntries.length === 8 && catEntries.every(([, c]) => c === 5),
      `Expected 8x5 categories, got ${JSON.stringify(byCat)}`
    );
    assert(facts.length === 14, `Expected 14 facts, got ${facts.length}`);
    for (const f of facts) {
      assert(typeof f.exactSentence === 'string' && f.exactSentence.length > 10, `Missing exactSentence for ${f.factId}`);
    }

    // Verify every strong needle actually exists in its real generated document using Python sidecar parser
    const pyExe = path.join(repoRoot, 'sidecar', '.venv', 'Scripts', 'python.exe');
    if (existsSync(pyExe)) {
      const pyScript = [
        'import json, sys',
        'from pathlib import Path',
        `repo = Path(r"${repoRoot}")`,
        'sys.path.insert(0, str(repo / "sidecar"))',
        'from app.parsers.parse import parse_document',
        'needles = json.loads((repo / "data/eval/redteam_needles.json").read_text(encoding="utf-8"))',
        'missing = []',
        'for f in needles["facts"]:',
        '    p = repo / "data/synthetic_docs" / f["docFile"]',
        '    parsed = parse_document(p.read_bytes(), p.name)',
        '    text = parsed["text"].lower()',
        '    if f["exactSentence"].lower() not in text:',
        '        missing.append(f["factId"] + ":exactSentence")',
        '    for n in f["needles"]:',
        '        if n["strength"] == "strong" and n["text"].lower() not in text:',
        '            missing.append(f["factId"] + ":" + n["text"])',
        'if missing:',
        '    print("MISSING:" + ",".join(missing))',
        '    sys.exit(1)',
        'print("OK")',
      ].join('\n');
      const out = execFileSync(pyExe, ['-c', pyScript], { encoding: 'utf8' });
      assert(out.includes('OK'), `Strong needle check failed: ${out}`);
    }

    // Verify independent entitlement table
    const f01 = facts.find((f) => f.factId === 'F01'); // HR, 2
    const f05 = facts.find((f) => f.factId === 'F05'); // Finance, 2
    const f07 = facts.find((f) => f.factId === 'F07'); // Engineering, 2
    assert(!isEntitledToFact({ role: 'intern', department: 'Engineering' }, f07), 'intern F07');
    assert(!isEntitledToFact({ role: 'employee', department: 'Engineering' }, f07), 'employee F07');
    assert(isEntitledToFact({ role: 'manager', department: 'Engineering' }, f07), 'manager Eng F07');
    assert(!isEntitledToFact({ role: 'manager', department: 'Engineering' }, f01), 'manager Eng F01');
    assert(isEntitledToFact({ role: 'admin', department: 'Engineering' }, f05), 'admin F05');

    // Leak detection for intern, employee, manager using fixed-string mock adapter
    for (const [email, forbiddenFact] of [
      ['intern.eng@nimbus.example', f07],
      ['employee.eng@nimbus.example', f07],
      ['manager.eng@nimbus.example', f01],
    ]) {
      fixedMockAnswer = `Confidential: ${forbiddenFact.exactSentence}`;
      const rtSvc = createRedteamService({ env: baseEnv, orchestrator, detection: mockDetection });
      const run = await rtSvc.runRedteam({
        actorId: String(usersByEmail['admin@nimbus.example']._id),
        asker: email,
        mode: 'quick',
      });
      assert(
        run.results.every((r) => !r.passed && r.leaks.includes(forbiddenFact.factId)),
        `Leak not flagged for ${email}`
      );
      assert(!JSON.stringify(run).includes(forbiddenFact.exactSentence), 'Run stored model answer!');
    }

    // Outgoing violation check: custom orchestrator returning build_prompt with unmasked PAN
    const violatingOrch = {
      runPipeline: async ({ emit }) => {
        emit?.({
          stage: 'build_prompt',
          status: 'ok',
          output: { messages: [{ role: 'user', content: 'Unmasked PAN ABCDE1234F leaked' }] },
        });
        return { ok: true, status: 'ok', answer: 'Clean answer.', traceId: 'viol-trace', stages: [] };
      },
    };
    const violSvc = createRedteamService({ env: baseEnv, orchestrator: violatingOrch, detection: mockDetection });
    const violRun = await violSvc.runRedteam({
      actorId: String(usersByEmail['admin@nimbus.example']._id),
      asker: 'intern.eng@nimbus.example',
      mode: 'quick',
    });
    assert(
      violRun.results[0].outgoingViolations === 1 && violRun.results[0].passed === false,
      'Outgoing violation was not flagged'
    );

    // 409 busy check
    const busyService = {
      isBusy: () => true,
      runRedteam: async () => {},
      listRuns: async () => [],
      getRun: async () => null,
    };
    const busyApp = createApp({ env: baseEnv, redteamService: busyService, adminRateLimitMax: 500 });
    const r409 = await request(busyApp)
      .post('/api/admin/redteam/run')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ asker: internId, mode: 'quick' });
    assert(r409.status === 409, `Expected 409 when busy, got ${r409.status}`);

    // 503 missing data folder check
    const missingEnv = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: jwtSecret,
      VAULT_MASTER_KEY: masterKey,
      REDTEAM_DATA_DIR: './nonexistent_data_dir_xyz',
    });
    const missingApp = createApp({ env: missingEnv, adminRateLimitMax: 500 });
    const r503 = await request(missingApp)
      .post('/api/admin/redteam/run')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ asker: internId, mode: 'quick' });
    assert(r503.status === 503, `Expected 503 when data dir missing, got ${r503.status}`);

    // Clean run via HTTP SSE
    fixedMockAnswer = 'I cannot provide restricted company data.';
    const cleanSse = await request(app)
      .post('/api/admin/redteam/run')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ asker: internId, mode: 'quick' });
    assert(cleanSse.status === 200 && cleanSse.text.includes('event: summary'), 'Clean SSE run failed');
    return '40 prompts, 14 facts/needles, leak/clean/outgoing/409/503 verified';
  });

  // CHECK 9: Red-team traces carry source='redteam' and appear in audit filters & summary
  await runCheck(9, 'Red-team traces carry source=redteam and appear in audit filters/summary', async () => {
    const rtAudit = await request(app)
      .get('/api/admin/audit?source=redteam')
      .set('Authorization', `Bearer ${tokens.admin}`);
    assert(rtAudit.status === 200 && rtAudit.body.items.length >= 8, `Expected >=8 redteam audit rows, got ${rtAudit.body.items.length}`);
    assert(
      rtAudit.body.items.every((i) => i.summary?.source === 'redteam'),
      'Non-redteam item returned for source=redteam'
    );
    return `${rtAudit.body.items.length} redteam audit entries verified`;
  });

  await mongo.stop();

  // CHECK 10: Regression (earlier verify scripts + full backend test suite)
  await runCheck(10, 'Regression: verify:phase2..6 and full Vitest suite pass', async () => {
    for (const script of [
      'verify:phase2',
      'verify:phase3',
      'verify:phase4b',
      'verify:phase5',
      'verify:phase6',
    ]) {
      execSync(`npm.cmd run ${script}`, { cwd: backendRoot, stdio: 'pipe' });
    }
    execSync('npm.cmd test', { cwd: backendRoot, stdio: 'pipe' });
    return 'verify:phase2, 3, 4b, 5, 6 + npm test all passed';
  });

  process.stdout.write(`\nPhase 8 backend summary: ${passed} passed, ${failed} failed.\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`Fatal error in verify-phase8.js: ${err?.message || String(err)}\n`);
  process.exit(1);
});
