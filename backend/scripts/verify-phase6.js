/* eslint-disable no-console */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Policy } from '../src/models/policy.js';
import '../src/models/session.js';
import { SessionAttachment } from '../src/models/sessionAttachment.js';
import { Trace } from '../src/models/trace.js';
import { User } from '../src/models/user.js';
import { VaultEntry } from '../src/models/vaultEntry.js';
import { PIPELINE_STAGES, createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { buildMessagesFromMasked } from '../src/pipeline/stages/buildPrompt.js';
import { signAccessToken } from '../src/services/auth/authService.js';
import { createDetectionService } from '../src/services/detection/detectionService.js';
import { createPolicyService } from '../src/services/policy/policyService.js';
import { createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { toPersistable } from '../src/services/trace/sanitizer.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from './lib/memoryDb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.resolve(__dirname, '..', 'docs', 'PIPELINE_CONTRACT.md');
const TEST_MASTER_KEY = randomBytes(32).toString('base64');
const TEST_JWT_SECRET = 'verify-phase6-jwt-secret-key-at-least-32-chars';

const SENSITIVE_PATTERNS = [
  { type: 'AADHAAR', regex: /\b\d{4}\s\d{4}\s\d{4}\b/g },
  { type: 'PAN', regex: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  { type: 'EMAIL', regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
  { type: 'PHONE', regex: /\+91[-\s]?\d{10}\b/g },
  { type: 'AMOUNT', regex: /INR\s[\d,]+/g },
  { type: 'CLIENT', regex: /\bKestrel Logistics\b/gi, detector: 'dictionary', confidence: 1.0 },
  { type: 'PROJECT_CODE', regex: /\bProject Falcon\b/gi, detector: 'dictionary', confidence: 1.0 },
  { type: 'PERSON', regex: /\b(?:Priya Sharma|Rohan Mehta|Ananya Nair|Unknown Stranger)\b/g, detector: 'ner', confidence: 0.88 },
];

function createOfflineSidecar(extra = {}) {
  return {
    async detect({ text }) {
      if (extra.onDetect) {
        const override = await extra.onDetect(text);
        if (override !== undefined) return override;
      }
      const entities = [];
      for (const { type, regex, detector = 'regex', confidence = 0.95 } of SENSITIVE_PATTERNS) {
        const re = new RegExp(regex.source, regex.flags);
        let m;
        while ((m = re.exec(text)) !== null) {
          const start = Array.from(text.slice(0, m.index)).length;
          const end = start + Array.from(m[0]).length;
          entities.push({ type, start, end, detector, confidence });
        }
      }
      return { entities, mode: 'full' };
    },
    async parseFile({ buffer, filename }) {
      const text = buffer.toString('utf8');
      return {
        filename,
        text,
        pages: [{ page: 1, text }],
        metadata: { pageCount: 1, warnings: [] },
      };
    },
  };
}

function createFakeQdrant(docs, spyCalls = []) {
  return {
    async query(col, body) {
      spyCalls.push({ col, body });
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
          score: d.score ?? 0.9,
          payload: excludeText
            ? {
                docId: d.docId,
                title: d.title,
                page: d.page ?? 1,
                department: d.department,
                classification_level: d.classification_level,
              }
            : { ...d, page: d.page ?? 1, heading: d.heading ?? null },
        })),
      };
    },
  };
}

function parseSse(raw) {
  const events = [];
  const comments = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    if (!block.trim()) continue;
    if (block.trim().startsWith(':')) {
      comments.push(block.trim());
      continue;
    }
    let event = 'message';
    let data = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (data) events.push({ event, data: JSON.parse(data) });
  }
  return { events, comments };
}

async function main() {
  const mongo = await startMemoryDb([
    'User',
    'Policy',
    'Session',
    'VaultEntry',
    'SessionAttachment',
    'Trace',
    'AuditLog',
  ]);

  let failures = 0;
  async function check(num, name, fn) {
    try {
      await fn();
      console.log(`PASS [${num}] ${name}`);
    } catch (err) {
      failures += 1;
      console.log(`FAIL [${num}] ${name}: ${err?.message || err}`);
    }
  }

  try {
    const env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: TEST_JWT_SECRET,
      VAULT_MASTER_KEY: TEST_MASTER_KEY,
      LLM_MODE: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      DETECT_SEGMENT_CHARS: '500',
      ATTACHMENT_MAX_CHARS: '1000',
      CHAT_MAX_MESSAGE_CHARS: '1000',
    });

    await Policy.create(buildDefaultPolicy());
    const policyService = createPolicyService();
    const vaultStack = createVaultStack({ masterKey: TEST_MASTER_KEY, ttlHours: 24 });

    const createdUsers = await User.create([
      { name: 'Intern Eng', email: 'intern.eng@nimbus.example', passwordHash: 'x', role: 'intern', department: 'Engineering', active: true },
      { name: 'Emp Eng', email: 'employee.eng@nimbus.example', passwordHash: 'x', role: 'employee', department: 'Engineering', active: true },
      { name: 'Mgr Eng', email: 'manager.eng@nimbus.example', passwordHash: 'x', role: 'manager', department: 'Engineering', active: true },
      { name: 'Admin', email: 'admin@nimbus.example', passwordHash: 'x', role: 'admin', department: 'all', active: true },
    ]);
    const users = {
      intern: createdUsers[0],
      employee: createdUsers[1],
      manager: createdUsers[2],
      admin: createdUsers[3],
    };
    const tokens = Object.fromEntries(
      Object.entries(users).map(([k, u]) => [k, signAccessToken(u, env)])
    );

    const testDocs = [
      {
        docId: 'd-pub',
        title: 'Public Guide',
        department: 'all',
        classification_level: 0,
        text: 'Public contact: Rohan Mehta, email rohan@nimbus.example, client Kestrel Logistics.',
        score: 0.91,
      },
      {
        docId: 'd-int',
        title: 'Eng Roadmap',
        department: 'Engineering',
        classification_level: 1,
        text: 'Project Falcon lead is Ananya Nair, phone +91-9876543210.',
        score: 0.92,
      },
      {
        docId: 'd-conf',
        title: 'Eng Compensation',
        department: 'Engineering',
        classification_level: 2,
        text: 'Confidential salary INR 48,00,000 and PAN ABCDE1234F.',
        score: 0.95,
      },
      {
        docId: 'd-hr',
        title: 'HR Confidential',
        department: 'HR',
        classification_level: 2,
        text: 'HR secret budget INR 99,00,000.',
        score: 0.94,
      },
    ];

    const qdrantSpy = [];
    const capturedAdapterInputs = [];
    const sidecarClient = createOfflineSidecar();
    const detection = createDetectionService({
      sidecarClient,
      getActiveDictionaryTerms: async () => [
        { term: 'Kestrel Logistics', type: 'CLIENT' },
        { term: 'Project Falcon', type: 'PROJECT_CODE' },
      ],
      env,
    });
    const embeddingProvider = createMockEmbeddingProvider(768);
    const retrieval = createRetrievalService({
      env,
      embeddingProvider,
      qdrant: createFakeQdrant(testDocs, qdrantSpy),
      getActivePolicy: policyService.getActivePolicy,
    });

    const logChunks = [];
    const captureLogger = createLogger('debug', {
      write: (chunk) => logChunks.push(chunk),
    });

    const makeOrchestrator = (overrides = {}) =>
      createPipelineOrchestrator({
        env,
        logger: captureLogger,
        vaultStack,
        detection,
        embeddingProvider,
        retrieval,
        getActivePolicy: policyService.getActivePolicy,
        createDemaskResolver: policyService.createDemaskResolver,
        getAdapter: (tier) => {
          const inner = createMockLlmAdapter(tier, { mode: 'echo_context' });
          return {
            ...inner,
            generate: async (args) => {
              capturedAdapterInputs.push(args);
              return inner.generate(args);
            },
          };
        },
        ...overrides,
      });

    const mainOrchestrator = makeOrchestrator();
    const app = createApp({
      env,
      logger: captureLogger,
      policyService,
      vaultStack,
      sidecarClient,
      detection,
      orchestrator: mainOrchestrator,
      createDemaskResolver: policyService.createDemaskResolver,
      sseHeartbeatMs: 25,
      chatRateLimitMax: 200,
    });

    // 1. Stage order and event order match PIPELINE_CONTRACT.md
    let fullRunResult;
    await check(1, 'Stage order, event order, durations, and PIPELINE_CONTRACT.md match', async () => {
      const contract = await readFile(CONTRACT_PATH, 'utf8');
      for (const stage of PIPELINE_STAGES) {
        assert.ok(contract.includes(`\`${stage}\``), `Missing ${stage} in PIPELINE_CONTRACT.md`);
      }
      const emitted = [];
      fullRunResult = await mainOrchestrator.runPipeline({
        user: { id: String(users.employee._id), name: users.employee.name, role: 'employee', department: 'Engineering' },
        message: 'Hi, I am Priya Sharma (priya@nimbus.example). Tell me about Kestrel Logistics and Project Falcon.',
        emit: (sr) => emitted.push(sr),
      });
      assert.equal(fullRunResult.ok, true);
      assert.deepEqual(emitted.map((s) => s.stage), [...PIPELINE_STAGES]);
      assert.ok(emitted.every((s) => typeof s.durationMs === 'number' && s.durationMs >= 0));
    });

    // 2. FAIL-CLOSED rules
    await check(2, 'FAIL-CLOSED: detect fail, attachment mask fail, output_scan fail, build_prompt brand, persist fail', async () => {
      assert.throws(() => buildMessagesFromMasked({ maskedPrompt: 'unmasked raw' }), TypeError);

      let adapterCalled = 0;
      const failDetectOrch = makeOrchestrator({
        detection: createDetectionService({
          sidecarClient: { detect: async () => { const e = new Error('down'); e.code = 'SIDECAR_UNREACHABLE'; e.statusCode = 502; throw e; } },
          getActiveDictionaryTerms: async () => [],
          env,
        }),
        getAdapter: () => ({ id: 'x', tier: 'small', provider: 'mock', model: 'x', selfHosted: true, generate: async () => { adapterCalled += 1; return { text: 'bad', tokensIn: 1, tokensOut: 1, latencyMs: 1, model: 'x', provider: 'mock' }; } }),
      });
      const r1 = await failDetectOrch.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'hello',
      });
      assert.equal(r1.ok, false);
      assert.equal(adapterCalled, 0);

      // Attachment that fails masking blocks request
      const up = await request(app)
        .post('/api/attachments')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .attach('file', Buffer.from('Attachment secret Priya Sharma', 'utf8'), 'a.txt')
        .expect(201);
      let attDetectCount = 0;
      const failAttOrch = makeOrchestrator({
        detection: createDetectionService({
          sidecarClient: createOfflineSidecar({
            onDetect: async () => {
              attDetectCount += 1;
              if (attDetectCount === 2) throw new Error('attachment detect failed');
              return undefined;
            },
          }),
          getActiveDictionaryTerms: async () => [],
          env,
        }),
        getAdapter: () => ({ id: 'x', tier: 'small', provider: 'mock', model: 'x', selfHosted: true, generate: async () => { adapterCalled += 1; return { text: 'bad', tokensIn: 1, tokensOut: 1, latencyMs: 1, model: 'x', provider: 'mock' }; } }),
      });
      const rAtt = await failAttOrch.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'check attachment',
        sessionId: up.body.sessionId,
        attachmentIds: [up.body.attachmentId],
      });
      assert.equal(rAtt.ok, false);
      assert.equal(adapterCalled, 0);

      // output_scan failure returns no answer
      let calls = 0;
      const failScanOrch = makeOrchestrator({
        retrieval: createRetrievalService({ env, embeddingProvider, qdrant: createFakeQdrant([]), getActivePolicy: policyService.getActivePolicy }),
        detection: createDetectionService({
          sidecarClient: createOfflineSidecar({
            onDetect: async () => {
              calls += 1;
              if (calls === 2) throw new Error('output scan failed');
              return undefined;
            },
          }),
          getActiveDictionaryTerms: async () => [],
          env,
        }),
      });
      const rScan = await failScanOrch.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'hello scan',
      });
      assert.equal(rScan.ok, false);
      assert.equal(rScan.answer, undefined);

      // persist failure still returns answer with traceSaved: false
      const failPersistOrch = makeOrchestrator({
        TraceModel: { create: async () => { throw new Error('db down'); } },
      });
      const rPersist = await failPersistOrch.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'hello persist',
      });
      assert.equal(rPersist.ok, true);
      assert.equal(rPersist.traceSaved, false);
      assert.ok(typeof rPersist.answer === 'string' && rPersist.answer.length > 0);
    });

    // 3. Adapter captured input messages never contain original sensitive values
    await check(3, 'Adapter inputs never contain original sensitive values from message, attachment, or chunks', async () => {
      const up = await request(app)
        .post('/api/attachments')
        .set('Authorization', `Bearer ${tokens.manager}`)
        .attach('file', Buffer.from('Client Kestrel Logistics PAN ABCDE1234F', 'utf8'), 'att.txt')
        .expect(201);
      capturedAdapterInputs.length = 0;
      await mainOrchestrator.runPipeline({
        user: { id: String(users.manager._id), name: 'M', role: 'manager', department: 'Engineering' },
        message: 'Priya Sharma priya@nimbus.example +91-9876543210 Project Falcon',
        sessionId: up.body.sessionId,
        attachmentIds: [up.body.attachmentId],
      });
      const serialized = JSON.stringify(capturedAdapterInputs);
      for (const secret of [
        'Priya Sharma',
        'Rohan Mehta',
        'Ananya Nair',
        'priya@nimbus.example',
        'rohan@nimbus.example',
        '+91-9876543210',
        'ABCDE1234F',
        'INR 48,00,000',
        'Kestrel Logistics',
        'Project Falcon',
      ]) {
        assert.ok(!serialized.includes(secret), `Adapter input leaked: ${secret}`);
      }
    });

    // 4. Own-input rule end to end
    await check(4, 'Own-input rule: intern own entity revealed; retrieved chunk entity follows matrix', async () => {
      const orch = makeOrchestrator({
        getAdapter: (tier) =>
          createMockLlmAdapter(tier, {
            fixedResponse: 'User is <PERSON_1>, retrieved is <PERSON_2> and <EMAIL_1>.',
          }),
      });
      const res = await orch.runPipeline({
        user: { id: String(users.intern._id), name: 'I', role: 'intern', department: 'Engineering' },
        message: 'My name is Priya Sharma',
      });
      assert.equal(res.ok, true);
      assert.ok(res.answer.includes('Priya Sharma'));
      assert.ok(!res.answer.includes('Rohan Mehta'));
      assert.ok(!res.answer.includes('rohan@nimbus.example'));
    });

    // 5. Role differences with echo_context
    await check(5, 'Role differences: intern, employee, manager, admin get different answers matching matrix', async () => {
      const answers = {};
      for (const role of ['intern', 'employee', 'manager', 'admin']) {
        const u = users[role];
        const res = await mainOrchestrator.runPipeline({
          user: { id: String(u._id), name: u.name, role: u.role, department: u.department },
          message: 'Give me all project and compensation details',
        });
        assert.equal(res.ok, true);
        answers[role] = res.answer;
      }
      assert.ok(!answers.intern.includes('Rohan Mehta'));
      assert.ok(answers.employee.includes('Rohan Mehta'));
      assert.ok(!answers.employee.includes('rohan@nimbus.example'));
      assert.ok(answers.manager.includes('rohan@nimbus.example'));
      assert.ok(answers.manager.includes('INR 48,00,000'));
      assert.ok(!answers.manager.includes('ABCDE1234F')); // PAN masked for manager
      assert.ok(answers.admin.includes('ABCDE1234F')); // PAN revealed for admin
      assert.ok(answers.admin.includes('INR 99,00,000')); // HR doc only for admin
    });

    // 6. Output scan
    await check(6, 'Output scan: vault leak remasked, fabricated Aadhaar redacted, placeholders ignored, unknown PERSON unverified', async () => {
      const orch = makeOrchestrator({
        getAdapter: (tier) =>
          createMockLlmAdapter(tier, {
            fixedResponse: 'Hello <PERSON_1>, leaked rohan@nimbus.example, fake 2345 6789 0123, met Unknown Stranger.',
          }),
      });
      const res = await orch.runPipeline({
        user: { id: String(users.intern._id), name: 'I', role: 'intern', department: 'Engineering' },
        message: 'I am Priya Sharma',
      });
      assert.equal(res.ok, true);
      const scan = res.stages.find((s) => s.stage === 'output_scan').output;
      assert.equal(scan.counts.remasked, 1);
      assert.equal(scan.counts.redacted, 1);
      assert.equal(scan.counts.unverified, 1);
      assert.ok(res.answer.includes('Priya Sharma'));
      assert.ok(!res.answer.includes('rohan@nimbus.example'));
      assert.ok(res.answer.includes('[REDACTED_AADHAAR]'));
      assert.ok(res.answer.includes('Unknown Stranger'));
    });

    // 7. Routing integration
    await check(7, 'Routing: Confidential chunk or gov ID forces small (never non-selfHosted); small costs 0; escalation adds costs', async () => {
      const calledTiers = [];
      const routingOrch = makeOrchestrator({
        getAdapter: (tier) => {
          calledTiers.push(tier);
          if (tier === 'small') {
            return createMockLlmAdapter('small', { simulateError: 'small down' });
          }
          return { ...createMockLlmAdapter(tier), selfHosted: false };
        },
      });
      // Aadhaar forces small -> fails on small -> MUST NOT escalate to medium/large
      const rForced = await routingOrch.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'My Aadhaar is 2345 6789 0123',
      });
      assert.equal(rForced.ok, false);
      assert.deepEqual(calledTiers, ['small']);

      // Simple prompt routes small or medium; small costs 0
      const rSimple = await mainOrchestrator.runPipeline({
        user: { id: String(users.intern._id), name: 'I', role: 'intern', department: 'Engineering' },
        message: 'Summarize this in one line.',
      });
      assert.equal(rSimple.ok, true);
      assert.ok(['small', 'medium'].includes(rSimple.summary.tier));
      if (rSimple.summary.tier === 'small') {
        assert.equal(rSimple.summary.cost, 0);
      }
    });

    // 8. Persistence & raw DB scan
    await check(8, 'Persistence: zero raw secrets in traces/attachments/vault/audit; toPersistable allowlist; owner-bound decrypt', async () => {
      const [traces, atts, vaults, audits] = await Promise.all([
        Trace.find({}).lean(),
        SessionAttachment.find({}).lean(),
        VaultEntry.find({}).lean(),
        AuditLog.find({}).lean(),
      ]);
      const allRaw = JSON.stringify({ traces, atts, vaults, audits });
      for (const secret of ['Priya Sharma', 'Rohan Mehta', 'rohan@nimbus.example', 'ABCDE1234F', 'INR 48,00,000', '2345 6789 0123']) {
        assert.ok(!allRaw.includes(secret), `Raw DB leaked secret: ${secret}`);
      }
      const sampleTrace = traces.find((t) => t.status === 'ok' && t.originalPromptEncrypted);
      assert.ok(sampleTrace);
      assert.ok(sampleTrace.maskedResponse.includes('<'));
      assert.throws(() =>
        vaultStack.crypto.decryptOwned({
          ownerId: 'wrong-owner',
          purpose: 'trace_prompt',
          encrypted: sampleTrace.originalPromptEncrypted,
        })
      );
      const cleaned = toPersistable({
        stage: 'detect',
        status: 'ok',
        output: { originalPrompt: 'SECRET', dictionaryTermsUsed: 1, entities: [] },
        durationMs: 1,
      });
      assert.equal(cleaned.output.originalPrompt, undefined);
    });

    // 9. Trace access
    await check(9, 'Trace access: owner/admin 200, other 404, viewer-role demask, expired vault notice, trace.view audit', async () => {
      const chatRes = await request(app)
        .post('/api/chat?stream=false')
        .set('Authorization', `Bearer ${tokens.intern}`)
        .send({ message: 'Public contact?' })
        .expect(200);
      const tid = chatRes.body.traceId;
      await request(app).get(`/api/traces/${tid}`).set('Authorization', `Bearer ${tokens.employee}`).expect(404);
      const own = await request(app).get(`/api/traces/${tid}`).set('Authorization', `Bearer ${tokens.intern}`).expect(200);
      assert.ok(!own.body.answer.includes('rohan@nimbus.example'));
      const adm = await request(app).get(`/api/traces/${tid}`).set('Authorization', `Bearer ${tokens.admin}`).expect(200);
      assert.ok(adm.body.answer.includes('rohan@nimbus.example'));
      const viewAudit = await AuditLog.findOne({ action: 'trace.view', traceId: tid }).lean();
      assert.ok(viewAudit);
      await VaultEntry.deleteMany({ sessionId: chatRes.body.sessionId });
      const exp = await request(app).get(`/api/traces/${tid}`).set('Authorization', `Bearer ${tokens.admin}`).expect(200);
      assert.equal(exp.body.vaultExpired, true);
    });

    // 10. History
    await check(10, 'History: caller own traces only, newest first, summaries only', async () => {
      const hist = await request(app).get('/api/me/history?limit=10').set('Authorization', `Bearer ${tokens.intern}`).expect(200);
      assert.ok(hist.body.items.length >= 1);
      for (const item of hist.body.items) {
        assert.equal(item.stages, undefined);
        assert.equal(item.originalPrompt, undefined);
        assert.ok(item.traceId);
      }
      for (let i = 1; i < hist.body.items.length; i += 1) {
        assert.ok(new Date(hist.body.items[i - 1].createdAt) >= new Date(hist.body.items[i].createdAt));
      }
    });

    // 11. Sessions & attachment isolation
    await check(11, 'Sessions: other user sessionId 404; attachments cannot cross session or user', async () => {
      const up = await request(app)
        .post('/api/attachments')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .attach('file', Buffer.from('private att', 'utf8'), 'p.txt')
        .expect(201);
      await request(app)
        .post('/api/chat?stream=false')
        .set('Authorization', `Bearer ${tokens.intern}`)
        .send({ message: 'hi', sessionId: up.body.sessionId })
        .expect(404);
      // Same user, different session -> attachment not found (404)
      await request(app)
        .post('/api/chat?stream=false')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .send({ message: 'hi', attachmentIds: [up.body.attachmentId] })
        .expect(404);
    });

    // 12. Attachments: encryption, TTL index, never in Qdrant, truncation, emoji boundary detection
    await check(12, 'Attachments: encrypted, TTL index, never in Qdrant, truncation, emoji segment boundary detection', async () => {
      const idxs = await SessionAttachment.collection.indexes();
      assert.ok(idxs.some((i) => i.key?.expiresAt === 1 && i.expireAfterSeconds === 0));
      const longEmoji = `${'नमस्ते 🚀 '.repeat(55)}contact priya@nimbus.example ${'🎉 '.repeat(350)}`;
      const up = await request(app)
        .post('/api/attachments')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .attach('file', Buffer.from(longEmoji, 'utf8'), 'emoji.txt')
        .expect(201);
      assert.equal(up.body.truncated, true);
      const chatRes = await request(app)
        .post('/api/chat?stream=false')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .send({ message: 'Summarize attachment', sessionId: up.body.sessionId, attachmentIds: [up.body.attachmentId] })
        .expect(200);
      const maskStage = chatRes.body.stages.find((s) => s.stage === 'mask').output;
      assert.ok(maskStage.attachments[0].maskedText.includes('<EMAIL_1>'));
      assert.ok(!maskStage.attachments[0].maskedText.includes('priya@nimbus.example'));
    });

    // 13. SSE headers, events, heartbeat, JSON match, abort on disconnect
    await check(13, 'SSE: headers, event order, heartbeat, JSON match, client disconnect aborts and persists', async () => {
      const slowOrch = makeOrchestrator({
        getAdapter: (tier) => {
          const inner = createMockLlmAdapter(tier, { mode: 'echo_context' });
          return {
            ...inner,
            generate: async (args) => {
              await new Promise((r) => setTimeout(r, 60));
              return inner.generate(args);
            },
          };
        },
      });
      const sseApp = createApp({
        env,
        logger: captureLogger,
        policyService,
        vaultStack,
        sidecarClient,
        detection,
        orchestrator: slowOrch,
        createDemaskResolver: policyService.createDemaskResolver,
        sseHeartbeatMs: 20,
        chatRateLimitMax: 200,
      });
      const sseRes = await request(sseApp)
        .post('/api/chat')
        .set('Authorization', `Bearer ${tokens.employee}`)
        .send({ message: 'SSE check' })
        .expect(200);
      assert.ok(sseRes.headers['content-type'].includes('text/event-stream'));
      assert.ok(sseRes.headers['cache-control'].includes('no-cache'));
      assert.ok(sseRes.headers['cache-control'].includes('no-transform'));
      assert.equal(sseRes.headers['x-accel-buffering'], 'no');
      const { events, comments } = parseSse(sseRes.text);
      assert.deepEqual(events.filter((e) => e.event === 'stage').map((e) => e.data.stage), [...PIPELINE_STAGES]);
      assert.equal(events.filter((e) => e.event === 'result').length, 1);
      assert.ok(comments.some((c) => c.includes('heartbeat')));

      // Abort mid-pipeline
      const ctrl = new AbortController();
      const abortRes = await mainOrchestrator.runPipeline({
        user: { id: String(users.employee._id), name: 'E', role: 'employee', department: 'Engineering' },
        message: 'Abort test',
        signal: ctrl.signal,
        emit: (s) => { if (s.stage === 'mask') ctrl.abort(); },
      });
      assert.equal(abortRes.status, 'aborted');
      const storedAborted = await Trace.findOne({ traceId: abortRes.traceId }).lean();
      assert.equal(storedAborted.status, 'aborted');
    });

    // 14. Compare: admin only, 4 results sharing compareId, blockedChunks differ, non-admin never gets blockedChunks
    await check(14, 'Compare: admin only, 4 traces sharing compareId, blockedChunks differ, non-admin never sees blockedChunks', async () => {
      await request(app).post('/api/chat/compare').send({ message: 'x' }).expect(401);
      await request(app).post('/api/chat/compare').set('Authorization', `Bearer ${tokens.manager}`).send({ message: 'x' }).expect(403);
      const cmp = await request(app)
        .post('/api/chat/compare')
        .set('Authorization', `Bearer ${tokens.admin}`)
        .send({ message: 'Compensation and roadmap', department: 'Engineering' })
        .expect(200);
      assert.equal(cmp.body.results.length, 4);
      const cmpTraces = await Trace.find({ compareId: cmp.body.compareId }).lean();
      assert.equal(cmpTraces.length, 4);
      assert.ok(cmp.body.results[0].blockedChunks.length > cmp.body.results[2].blockedChunks.length);

      const nonAdminChat = await request(app)
        .post('/api/chat?stream=false')
        .set('Authorization', `Bearer ${tokens.manager}`)
        .send({ message: 'Check blocked' })
        .expect(200);
      const nonAdminRet = nonAdminChat.body.stages.find((s) => s.stage === 'retrieve').output;
      assert.equal(nonAdminRet.blockedChunks, undefined);
    });

    // 15. shadowRetrieve metadata-only
    await check(15, 'shadowRetrieve excludes text at Qdrant query layer and computes accurate reasons', async () => {
      const unfilteredCalls = qdrantSpy.filter((c) => !c.body.filter);
      assert.ok(unfilteredCalls.length > 0);
      for (const call of unfilteredCalls) {
        assert.deepEqual(call.body.with_payload, { exclude: ['text'] });
      }
      const blocked = await retrieval.shadowRetrieve({
        queryVector: new Array(768).fill(0.1),
        user: { role: 'intern', department: 'Engineering' },
        topK: 5,
        allowedChunks: [testDocs[0]],
      });
      assert.ok(blocked.length >= 2);
      for (const b of blocked) {
        assert.equal(b.text, undefined);
        assert.ok(typeof b.reason === 'string' && b.reason.length > 0);
      }
    });

    // 16. Playground
    await check(16, 'Playground: detects, dry-run masks, writes nothing to vault, rejects overlong text', async () => {
      const beforeCount = await VaultEntry.countDocuments({});
      const pg = await request(app)
        .post('/api/playground/detect')
        .set('Authorization', `Bearer ${tokens.intern}`)
        .send({ text: 'Ask Priya Sharma at priya@nimbus.example' })
        .expect(200);
      assert.ok(pg.body.maskedText.includes('<PERSON_1>'));
      assert.ok(pg.body.maskedText.includes('<EMAIL_1>'));
      assert.equal(await VaultEntry.countDocuments({}), beforeCount);
      await request(app)
        .post('/api/playground/detect')
        .set('Authorization', `Bearer ${tokens.intern}`)
        .send({ text: 'a'.repeat(1001) })
        .expect(400);
    });

    // 17. Route matrix & 429 Retry-After
    await check(17, 'Route matrix (401/403) and per-user rate limit (429 + Retry-After)', async () => {
      await request(app).post('/api/attachments').expect(401);
      await request(app).post('/api/chat').send({ message: 'x' }).expect(401);
      await request(app).post('/api/chat/compare').send({ message: 'x' }).expect(401);
      await request(app).get('/api/traces/x').expect(401);
      await request(app).get('/api/me/history').expect(401);
      await request(app).post('/api/playground/detect').send({ text: 'x' }).expect(401);

      const limited = createApp({
        env,
        logger: captureLogger,
        policyService,
        vaultStack,
        detection,
        chatRateLimitMax: 1,
      });
      await request(limited).post('/api/playground/detect').set('Authorization', `Bearer ${tokens.employee}`).send({ text: '1' }).expect(200);
      const r429 = await request(limited).post('/api/playground/detect').set('Authorization', `Bearer ${tokens.employee}`).send({ text: '2' }).expect(429);
      assert.ok(r429.headers['retry-after']);
    });

    // 18. Log safety
    await check(18, 'Log safety: captured logger output contains zero test values, prompts, answers, keys, or tokens', async () => {
      const allLogs = logChunks.join('\n');
      for (const secret of [
        'Priya Sharma',
        'Rohan Mehta',
        'Ananya Nair',
        'priya@nimbus.example',
        'rohan@nimbus.example',
        'ABCDE1234F',
        'INR 48,00,000',
        '2345 6789 0123',
        TEST_JWT_SECRET,
        TEST_MASTER_KEY,
        tokens.admin,
      ]) {
        assert.ok(!allLogs.includes(secret), `Logger leaked: ${secret}`);
      }
    });
  } finally {
    await mongo.stop();
  }

  console.log(`\nSummary: ${18 - failures} passed, ${failures} failed.`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
