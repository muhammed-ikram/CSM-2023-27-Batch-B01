import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Policy } from '../src/models/policy.js';
import '../src/models/session.js';
import { SessionAttachment } from '../src/models/sessionAttachment.js';
import '../src/models/trace.js';
import { User } from '../src/models/user.js';
import { VaultEntry } from '../src/models/vaultEntry.js';
import { PIPELINE_STAGES, createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { signAccessToken } from '../src/services/auth/authService.js';
import { createDetectionService } from '../src/services/detection/detectionService.js';
import { createPolicyService } from '../src/services/policy/policyService.js';
import { createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';

const TEST_MASTER_KEY = randomBytes(32).toString('base64');
const TEST_JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long';

function parseSseBody(raw) {
  const events = [];
  const comments = [];
  const blocks = raw.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    if (block.trim().startsWith(':')) {
      comments.push(block.trim());
      continue;
    }
    let event = 'message';
    let dataStr = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
    }
    if (dataStr) {
      events.push({ event, data: JSON.parse(dataStr) });
    }
  }
  return { events, comments };
}

describe('Phase 6 Part C: Endpoints & SSE', () => {
  let mongo;
  let env;
  let policyService;
  let vaultStack;
  let users;
  let tokens;
  let app;

  const docs = [
    {
      docId: 'doc-pub',
      title: 'Public Policy',
      department: 'all',
      classification_level: 0,
      text: 'Contact Priya Sharma at priya@nimbus.example for leave policy.',
      score: 0.9,
    },
    {
      docId: 'doc-conf-eng',
      title: 'Engineering Salaries',
      department: 'Engineering',
      classification_level: 2,
      text: 'Lead engineer salary is INR 42,00,000.',
      score: 0.95,
    },
  ];

  function createFakeSidecar() {
    const patterns = [
      { type: 'EMAIL', regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
      { type: 'PERSON', regex: /\b(?:Priya Sharma|Rohan Mehta)\b/g, detector: 'ner', confidence: 0.85 },
      { type: 'AMOUNT', regex: /INR\s[\d,]+/g },
    ];
    return {
      detect: vi.fn(async ({ text }) => {
        const entities = [];
        for (const { type, regex, detector = 'regex', confidence = 0.95 } of patterns) {
          const re = new RegExp(regex.source, 'g');
          let m;
          while ((m = re.exec(text)) !== null) {
            const start = Array.from(text.slice(0, m.index)).length;
            const end = start + Array.from(m[0]).length;
            entities.push({ type, start, end, detector, confidence });
          }
        }
        return { entities, mode: 'full' };
      }),
      parseFile: vi.fn(async ({ buffer, filename }) => ({
        filename,
        text: buffer.toString('utf8'),
        pages: [{ page: 1, text: buffer.toString('utf8') }],
        metadata: { pageCount: 1, warnings: [] },
      })),
    };
  }

  function buildFakeQdrant() {
    return {
      query: vi.fn(async (_col, body) => {
        let filtered = [...docs];
        if (body.filter?.must) {
          for (const cond of body.filter.must) {
            if (cond.key === 'classification_level' && cond.range?.lte !== undefined) {
              filtered = filtered.filter((d) => d.classification_level <= cond.range.lte);
            }
            if (cond.key === 'department' && Array.isArray(cond.match?.any)) {
              filtered = filtered.filter((d) => cond.match.any.includes(d.department));
            }
          }
        }
        const excludeText = body.with_payload?.exclude?.includes('text');
        return {
          points: filtered.map((d) => ({
            score: d.score,
            payload: excludeText
              ? {
                  docId: d.docId,
                  title: d.title,
                  page: 1,
                  department: d.department,
                  classification_level: d.classification_level,
                }
              : { ...d, page: 1, heading: null },
          })),
        };
      }),
    };
  }

  beforeAll(async () => {
    mongo = await startMemoryDb([
      'User',
      'Policy',
      'Session',
      'VaultEntry',
      'SessionAttachment',
      'Trace',
      'AuditLog',
    ]);
    env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: TEST_JWT_SECRET,
      VAULT_MASTER_KEY: TEST_MASTER_KEY,
      LLM_MODE: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      ATTACHMENT_MAX_CHARS: '200',
      CHAT_MAX_MESSAGE_CHARS: '500',
    });
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    await mongo.clear();
    await Policy.create(buildDefaultPolicy());
    policyService = createPolicyService();
    vaultStack = createVaultStack({ masterKey: TEST_MASTER_KEY, ttlHours: 24 });

    const createdUsers = await User.create([
      { name: 'Intern Eng', email: 'intern.eng@nimbus.example', passwordHash: 'x', role: 'intern', department: 'Engineering', active: true },
      { name: 'Emp Eng', email: 'employee.eng@nimbus.example', passwordHash: 'x', role: 'employee', department: 'Engineering', active: true },
      { name: 'Mgr Eng', email: 'manager.eng@nimbus.example', passwordHash: 'x', role: 'manager', department: 'Engineering', active: true },
      { name: 'Admin', email: 'admin@nimbus.example', passwordHash: 'x', role: 'admin', department: 'all', active: true },
    ]);
    users = {
      intern: createdUsers[0],
      employee: createdUsers[1],
      manager: createdUsers[2],
      admin: createdUsers[3],
    };
    tokens = {
      intern: signAccessToken(users.intern, env),
      employee: signAccessToken(users.employee, env),
      manager: signAccessToken(users.manager, env),
      admin: signAccessToken(users.admin, env),
    };

    const sidecarClient = createFakeSidecar();
    const detection = createDetectionService({
      sidecarClient,
      getActiveDictionaryTerms: async () => [],
      env,
    });
    const embeddingProvider = createMockEmbeddingProvider(768);
    const retrieval = createRetrievalService({
      env,
      embeddingProvider,
      qdrant: buildFakeQdrant(),
      getActivePolicy: policyService.getActivePolicy,
    });
    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection,
      embeddingProvider,
      retrieval,
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: (tier) => createMockLlmAdapter(tier, { mode: 'echo_context' }),
    });

    app = createApp({
      env,
      policyService,
      vaultStack,
      sidecarClient,
      detection,
      orchestrator,
      createDemaskResolver: policyService.createDemaskResolver,
      sseHeartbeatMs: 50,
      chatRateLimitMax: 50,
    });
  });

  it('enforces 401 unauthenticated and role rules across all new routes', async () => {
    await request(app).post('/api/attachments').expect(401);
    await request(app).post('/api/chat').send({ message: 'hi' }).expect(401);
    await request(app).post('/api/chat/compare').send({ message: 'hi' }).expect(401);
    await request(app).get('/api/traces/fake-id').expect(401);
    await request(app).get('/api/me/history').expect(401);
    await request(app).post('/api/playground/detect').send({ text: 'hi' }).expect(401);

    // Non-admin gets 403 on compare
    for (const role of ['intern', 'employee', 'manager']) {
      await request(app)
        .post('/api/chat/compare')
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send({ message: 'What is the salary?' })
        .expect(403);
    }
  });

  it('uploads attachment encrypted at rest, truncates overlong content, and enforces session ownership', async () => {
    const longContent = `Secret note for Priya Sharma: ${'A'.repeat(250)}`;
    const uploadRes = await request(app)
      .post('/api/attachments')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .attach('file', Buffer.from(longContent, 'utf8'), 'notes.txt')
      .expect(201);

    expect(uploadRes.body.attachmentId).toBeTruthy();
    expect(uploadRes.body.sessionId).toBeTruthy();
    expect(uploadRes.body.filename).toBe('notes.txt');
    expect(uploadRes.body.truncated).toBe(true);
    expect(uploadRes.body.chars).toBe(200);

    // Encrypted at rest: no plaintext in MongoDB
    const rawDoc = await SessionAttachment.findOne({ attachmentId: uploadRes.body.attachmentId }).lean();
    expect(JSON.stringify(rawDoc)).not.toContain('Priya Sharma');
    expect(JSON.stringify(rawDoc)).not.toContain('Secret note');

    // Another user cannot reuse that sessionId
    await request(app)
      .post('/api/chat?stream=false')
      .set('Authorization', `Bearer ${tokens.intern}`)
      .send({ message: 'hi', sessionId: uploadRes.body.sessionId })
      .expect(404);
  });

  it('streams SSE events in order with correct headers and matches ?stream=false JSON', async () => {
    const sseRes = await request(app)
      .post('/api/chat')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .send({ message: 'Tell me about leave policy' })
      .expect(200);

    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.headers['cache-control']).toContain('no-cache');
    expect(sseRes.headers['cache-control']).toContain('no-transform');
    expect(sseRes.headers['x-accel-buffering']).toBe('no');

    const { events } = parseSseBody(sseRes.text);
    const stageEvents = events.filter((e) => e.event === 'stage');
    expect(stageEvents.map((e) => e.data.stage)).toEqual([...PIPELINE_STAGES]);
    const resultEvent = events.find((e) => e.event === 'result');
    expect(resultEvent).toBeTruthy();
    expect(resultEvent.data.traceSaved).toBe(true);
    expect(resultEvent.data.answer).toContain('Priya Sharma');

    // JSON mode
    const jsonRes = await request(app)
      .post('/api/chat?stream=false')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .send({ message: 'Tell me about leave policy' })
      .expect(200);

    expect(jsonRes.body.traceSaved).toBe(true);
    expect(jsonRes.body.stages.map((s) => s.stage)).toEqual([...PIPELINE_STAGES]);
    expect(jsonRes.body.answer).toBe(resultEvent.data.answer);
  });

  it('runs /api/chat/compare for admin in JSON and SSE with 4 role results sharing compareId', async () => {
    const res = await request(app)
      .post('/api/chat/compare')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ message: 'What are the salaries and leave policy?', department: 'Engineering' })
      .expect(200);

    expect(res.body.compareId).toBeTruthy();
    expect(res.body.results).toHaveLength(4);
    expect(res.body.results.map((r) => r.role)).toEqual(['intern', 'employee', 'manager', 'admin']);

    // Intern & employee have Engineering Salaries blocked; manager & admin see it
    expect(res.body.results[0].blockedChunks.length).toBeGreaterThan(0);
    expect(res.body.results[2].blockedChunks.length).toBe(0);
    // Answers differ between intern (masked PERSON/EMAIL) and admin (revealed AMOUNT/EMAIL)
    expect(res.body.results[0].answer).not.toBe(res.body.results[3].answer);

    // SSE mode for compare
    const sseRes = await request(app)
      .post('/api/chat/compare?stream=true')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ message: 'Compare SSE test', department: 'Engineering' })
      .expect(200);

    const { events } = parseSseBody(sseRes.text);
    expect(events.filter((e) => e.event === 'compare_role')).toHaveLength(4);
    expect(events.filter((e) => e.event === 'result')).toHaveLength(1);
  });

  it('enforces trace access, viewer-role re-demasking, vault expiry notice, trace.view audit, and history pagination', async () => {
    const chatRes = await request(app)
      .post('/api/chat?stream=false')
      .set('Authorization', `Bearer ${tokens.intern}`)
      .send({ message: 'Leave policy question' })
      .expect(200);

    const traceId = chatRes.body.traceId;

    // Another non-admin user gets 404
    await request(app)
      .get(`/api/traces/${traceId}`)
      .set('Authorization', `Bearer ${tokens.employee}`)
      .expect(404);

    // Owner (intern) sees masked email/person from retrieved chunk
    const ownerTrace = await request(app)
      .get(`/api/traces/${traceId}`)
      .set('Authorization', `Bearer ${tokens.intern}`)
      .expect(200);
    expect(ownerTrace.body.originalPrompt).toBe('Leave policy question');
    expect(ownerTrace.body.answer).toContain('<EMAIL_1>');
    expect(ownerTrace.body.vaultExpired).toBe(false);

    // Admin sees re-demasked for admin role (reveals email) AND writes trace.view audit entry
    const adminTrace = await request(app)
      .get(`/api/traces/${traceId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .expect(200);
    expect(adminTrace.body.answer).toContain('priya@nimbus.example');
    const viewAudit = await AuditLog.findOne({ action: 'trace.view', traceId }).lean();
    expect(viewAudit).toBeTruthy();

    // Expire vault entries -> placeholders stay and vaultExpired is true
    await VaultEntry.deleteMany({ sessionId: chatRes.body.sessionId });
    const expiredTrace = await request(app)
      .get(`/api/traces/${traceId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .expect(200);
    expect(expiredTrace.body.vaultExpired).toBe(true);
    expect(expiredTrace.body.answer).toContain('<EMAIL_1>');

    // History returns only caller's own traces, summaries only
    const histIntern = await request(app)
      .get('/api/me/history?limit=10')
      .set('Authorization', `Bearer ${tokens.intern}`)
      .expect(200);
    expect(histIntern.body.items).toHaveLength(1);
    expect(histIntern.body.items[0].traceId).toBe(traceId);
    expect(histIntern.body.items[0]).not.toHaveProperty('stages');

    const histEmp = await request(app)
      .get('/api/me/history')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .expect(200);
    expect(histEmp.body.items).toHaveLength(0);
  });

  it('runs playground dry-run masking without writing to vault and rejects overlong text + enforces 429 rate limit', async () => {
    const pgRes = await request(app)
      .post('/api/playground/detect')
      .set('Authorization', `Bearer ${tokens.intern}`)
      .send({ text: 'Email Priya Sharma at priya@nimbus.example' })
      .expect(200);

    expect(pgRes.body.maskedText).toContain('<PERSON_1>');
    expect(pgRes.body.maskedText).toContain('<EMAIL_1>');
    expect(await VaultEntry.countDocuments({})).toBe(0);

    // Overlong text rejected with 400
    await request(app)
      .post('/api/playground/detect')
      .set('Authorization', `Bearer ${tokens.intern}`)
      .send({ text: 'x'.repeat(501) })
      .expect(400);

    // Rate limit 429 with Retry-After
    const limitedApp = createApp({
      env,
      policyService,
      vaultStack,
      detection: createDetectionService({
        sidecarClient: createFakeSidecar(),
        getActiveDictionaryTerms: async () => [],
        env,
      }),
      chatRateLimitMax: 2,
    });
    await request(limitedApp)
      .post('/api/playground/detect')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .send({ text: 'hi 1' })
      .expect(200);
    await request(limitedApp)
      .post('/api/playground/detect')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .send({ text: 'hi 2' })
      .expect(200);
    const rateRes = await request(limitedApp)
      .post('/api/playground/detect')
      .set('Authorization', `Bearer ${tokens.employee}`)
      .send({ text: 'hi 3' })
      .expect(429);
    expect(rateRes.headers['retry-after']).toBeTruthy();
  });
});
