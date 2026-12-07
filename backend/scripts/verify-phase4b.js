import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import { startMemoryDb } from './lib/memoryDb.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { createGeminiEmbeddingProvider } from '../src/adapters/embedding/gemini.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Document } from '../src/models/document.js';
import '../src/models/policy.js';
import '../src/models/user.js';
import { createDocumentService } from '../src/services/documents/documentService.js';
import { createPolicyService } from '../src/services/policy/index.js';
import {
  deterministicPointId,
  ensureCollection,
  ensurePayloadIndexes,
} from '../src/services/qdrant.js';
import { DEV_DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/services/seed/seedService.js';
import { SidecarError } from '../src/services/sidecar.js';

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

function norm(a) {
  return Math.sqrt(dot(a, a));
}

function createFakeQdrantStore() {
  const points = new Map();
  let failSetPayload = false;
  return {
    points,
    setFailSetPayload(v) {
      failSetPayload = v;
    },
    client: {
      async upsert(_col, { points: batch }) {
        for (const pt of batch) {
          points.set(pt.id, { id: pt.id, vector: pt.vector, payload: { ...pt.payload } });
        }
      },
      async setPayload(_col, { payload, filter }) {
        if (failSetPayload) {
          failSetPayload = false;
          throw new Error('Simulated Qdrant setPayload error');
        }
        const docId = filter?.must?.[0]?.match?.value;
        for (const pt of points.values()) {
          if (pt.payload.docId === docId) {
            pt.payload = { ...pt.payload, ...payload };
          }
        }
      },
      async delete(_col, { filter }) {
        const docId = filter?.must?.[0]?.match?.value;
        for (const [id, pt] of points.entries()) {
          if (pt.payload.docId === docId) {
            points.delete(id);
          }
        }
      },
      async scroll(_col, { filter }) {
        const docId = filter?.must?.[0]?.match?.value;
        const matched = [...points.values()].filter((pt) => pt.payload.docId === docId);
        return { points: matched, next_page_offset: null };
      },
    },
  };
}

async function main() {
  const results = [];
  function record(name, ok, detail = '') {
    const tag = ok ? 'PASS' : 'FAIL';
    process.stdout.write(`[${tag}] ${name}${detail ? ` — ${detail}` : ''}\n`);
    results.push({ name, ok });
  }

  // 1. Mock embeddings
  const mockProvider = createMockEmbeddingProvider();
  const [v1, v2, v3] = await mockProvider.embed(
    [
      'Nimbus engineering cloud deployment policy',
      'cloud deployment policy for engineering teams',
      'cafeteria lunch menu banana smoothie',
    ],
    { kind: 'document' }
  );
  const [v1Again] = await mockProvider.embed(['Nimbus engineering cloud deployment policy'], {
    kind: 'query',
  });
  const mockOk =
    v1.length === 768 &&
    JSON.stringify(v1) === JSON.stringify(v1Again) &&
    Math.abs(norm(v1) - 1) < 1e-6 &&
    dot(v1, v2) > dot(v1, v3);
  record('Mock embeddings: deterministic, 768-dim, unit length, similar scores higher', mockOk);

  // 2. Gemini provider (mocked SDK): batching, taskType, dim, retry 429, fail clearly without leaking text
  const geminiCalls = [];
  let retryAttempts = 0;
  const geminiOkClient = {
    models: {
      async embedContent(params) {
        geminiCalls.push(params);
        if (params.contents[0] === 'trigger-retry' && retryAttempts < 2) {
          retryAttempts += 1;
          const e = new Error('Rate limited');
          e.status = 429;
          throw e;
        }
        return {
          embeddings: params.contents.map((_, i) => ({
            values: Array.from({ length: 768 }, (__, j) => (j === i ? 4 : 0)),
          })),
        };
      },
    },
  };
  const geminiProvider = createGeminiEmbeddingProvider({
    model: 'gemini-embedding-001',
    dim: 768,
    batchSize: 2,
    client: geminiOkClient,
    sleep: async () => {},
  });
  const gDoc = await geminiProvider.embed(['d1', 'd2', 'd3'], { kind: 'document' });
  const gQuery = await geminiProvider.embed(['trigger-retry'], { kind: 'query' });

  const secretSentinel = 'SECRET_DOCUMENT_TEXT_NEVER_LOG_OR_THROW';
  let always429Tries = 0;
  const geminiFailProvider = createGeminiEmbeddingProvider({
    client: {
      models: {
        async embedContent() {
          always429Tries += 1;
          const e = new Error(`429 for ${secretSentinel}`);
          e.status = 429;
          throw e;
        },
      },
    },
    maxRetries: 5,
    sleep: async () => {},
  });
  let failErr = null;
  try {
    await geminiFailProvider.embed([secretSentinel], { kind: 'document' });
  } catch (err) {
    failErr = err;
  }

  const geminiOk =
    gDoc.length === 3 &&
    geminiCalls[0].contents.length === 2 &&
    geminiCalls[1].contents.length === 1 &&
    geminiCalls[0].config.taskType === 'RETRIEVAL_DOCUMENT' &&
    geminiCalls[0].config.outputDimensionality === 768 &&
    Math.abs(norm(gDoc[0]) - 1) < 1e-6 &&
    gQuery.length === 1 &&
    retryAttempts === 2 &&
    geminiCalls[geminiCalls.length - 1].config.taskType === 'RETRIEVAL_QUERY' &&
    always429Tries === 5 &&
    failErr !== null &&
    !failErr.message.includes(secretSentinel);
  record(
    'Gemini provider: batches, taskType, 768-dim, retries 429, fails cleanly without leaking text',
    geminiOk
  );

  // 3. Deterministic point IDs
  const p1 = deterministicPointId('doc-abc', 0);
  const p1Repeat = deterministicPointId('doc-abc', 0);
  const p2 = deterministicPointId('doc-abc', 1);
  const p3 = deterministicPointId('doc-def', 0);
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  record(
    'Point IDs are deterministic, unique, and valid UUIDs',
    uuidRe.test(p1) && p1 === p1Repeat && p1 !== p2 && p1 !== p3
  );

  // 4. Collection creation + indexes + dim mismatch failure
  let createdArgs = null;
  const createdIndexes = [];
  const setupQdrant = {
    async getCollection() {
      const e = new Error('Not found');
      e.status = 404;
      throw e;
    },
    async createCollection(name, cfg) {
      createdArgs = { name, cfg };
    },
    async createPayloadIndex(_name, cfg) {
      createdIndexes.push(`${cfg.field_name}:${cfg.field_schema}`);
    },
  };
  await ensureCollection({ qdrant: setupQdrant, collection: 'company_docs', dim: 768 });
  await ensurePayloadIndexes({ qdrant: setupQdrant, collection: 'company_docs' });
  let dimMismatchThrew = false;
  try {
    await ensureCollection({
      qdrant: {
        async getCollection() {
          return { config: { params: { vectors: { size: 384, distance: 'Cosine' } } } };
        },
      },
      collection: 'company_docs',
      dim: 768,
    });
  } catch {
    dimMismatchThrew = true;
  }
  record(
    'Qdrant ensureCollection (768 Cosine), payload indexes, and dim mismatch check',
    createdArgs?.cfg?.vectors?.size === 768 &&
      createdArgs?.cfg?.vectors?.distance === 'Cosine' &&
      createdIndexes.join(',') === 'classification_level:integer,department:keyword,docId:keyword' &&
      dimMismatchThrew
  );

  // 5-10. Admin document routes with in-memory MongoDB, mocked Qdrant/sidecar, captured logs
  const memDb = await startMemoryDb(['User', 'Policy', 'AuditLog', 'Document']);
  try {
    await memDb.clear();

    const env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'verify-phase4b-jwt-secret-at-least-32-chars!!',
      BCRYPT_ROUNDS: '4',
      LOGIN_RATE_LIMIT_MAX: '100',
      QDRANT_COLLECTION: 'test_verify_4b',
      MAX_UPLOAD_MB: '5',
    });

    await seedDatabase({ env, logger: pino({ level: 'silent' }) });

    let logOutput = '';
    const logStream = new Writable({
      write(chunk, _enc, cb) {
        logOutput += chunk.toString('utf8');
        cb();
      },
    });
    const testLogger = pino({ level: 'debug' }, logStream);

    const qdrantStore = createFakeQdrantStore();
    let failParseOnce = false;
    const fakeSidecar = {
      async parseFile({ filename, buffer }) {
        if (failParseOnce) {
          failParseOnce = false;
          throw new SidecarError(422, 'corrupt_file', 'Corrupt test file.');
        }
        return {
          filename,
          extension: filename.split('.').pop() || 'docx',
          text: buffer.toString('utf8'),
          pages: [{ page: 1, text: buffer.toString('utf8') }],
          metadata: { pageCount: 1, warnings: [] },
        };
      },
      async chunkPages({ pages }) {
        return {
          chunks: [
            { index: 0, text: pages[0].text, page: 1, heading: 'Sec 1', tokenEstimate: 10 },
            { index: 1, text: `${pages[0].text} extra`, page: 1, heading: 'Sec 1', tokenEstimate: 12 },
          ],
        };
      },
    };

    let embedCallCount = 0;
    const countingProvider = {
      ...mockProvider,
      async embed(texts, opts) {
        embedCallCount += 1;
        return mockProvider.embed(texts, opts);
      },
    };

    const documentService = createDocumentService({
      env,
      sidecar: fakeSidecar,
      embeddingProvider: countingProvider,
      qdrant: qdrantStore.client,
      logger: testLogger,
    });

    const app = createApp({
      env,
      logger: testLogger,
      policyService: createPolicyService(),
      documentService,
    });

    const tokens = {};
    for (const [role, email] of [
      ['admin', 'admin@nimbus.example'],
      ['manager', 'manager.eng@nimbus.example'],
      ['employee', 'employee.eng@nimbus.example'],
      ['intern', 'intern.eng@nimbus.example'],
    ]) {
      const lr = await request(app)
        .post('/api/auth/login')
        .send({ email, password: DEV_DEFAULT_SEED_PASSWORD });
      tokens[role] = lr.body.token;
    }

    // RBAC check across all admin document routes
    let rbacOk = true;
    const routes = [
      ['post', '/api/admin/documents'],
      ['get', '/api/admin/documents'],
      ['get', '/api/admin/documents/fake-id'],
      ['get', '/api/admin/documents/fake-id/chunks'],
      ['patch', '/api/admin/documents/fake-id'],
      ['delete', '/api/admin/documents/fake-id'],
    ];
    for (const [method, url] of routes) {
      const r401 = await request(app)[method](url);
      if (r401.status !== 401) rbacOk = false;
      for (const role of ['intern', 'employee', 'manager']) {
        const r403 = await request(app)
          [method](url)
          .set('Authorization', `Bearer ${tokens[role]}`);
        if (r403.status !== 403) rbacOk = false;
      }
    }
    record('Admin document routes enforce 401 unauth and 403 for intern/employee/manager', rbacOk);

    // Upload + traversal filename sanitization + counts
    const docText = 'SENSITIVE_VERIFY_4B_BODY_TEXT_777';
    const upRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'Engineering')
      .field('classification', 'public')
      .field('title', 'Evil Path Test')
      .attach('file', Buffer.from(docText), '..\\..\\evil.docx');

    const doc = upRes.body?.document;
    record(
      'Upload returns 201, counts match, and ..\\..\\evil.docx becomes evil.docx',
      upRes.status === 201 &&
        doc?.filename === 'evil.docx' &&
        doc?.chunkCount === 2 &&
        doc?.pageCount === 1 &&
        qdrantStore.points.size === 2
    );

    // Duplicate 409
    const dupRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'Engineering')
      .field('classification', '0')
      .attach('file', Buffer.from(docText), 'dup.docx');
    record('Duplicate sha256 returns 409', dupRes.status === 409);

    // Failure sets failed status
    failParseOnce = true;
    const failRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'HR')
      .field('classification', '0')
      .attach('file', Buffer.from('corrupt-bytes-here'), 'bad.docx');
    const failedDoc = await Document.findOne({ status: 'failed' }).lean();
    record(
      'Parse failure returns 422 and sets status=failed in MongoDB',
      failRes.status === 422 && failedDoc !== null && Boolean(failedDoc.errorMessage)
    );

    // PATCH updates both or neither (no embedding calls)
    const embedsBeforePatch = embedCallCount;
    qdrantStore.setFailSetPayload(true);
    const patchFail = await request(app)
      .patch(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ classification: 'confidential' });
    const mongoAfterFail = await Document.findOne({ docId: doc.docId }).lean();

    const patchOk = await request(app)
      .patch(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ classification: 'confidential', department: 'HR' });
    const qdrantAfterPatch = [...qdrantStore.points.values()].every(
      (pt) => pt.payload.classification_level === 2 && pt.payload.department === 'HR'
    );
    record(
      'PATCH updates both stores or neither with zero embedding calls',
      patchFail.status === 500 &&
        mongoAfterFail.classification_level === 0 &&
        patchOk.status === 200 &&
        patchOk.body.document.classification_level === 2 &&
        patchOk.body.document.department === 'HR' &&
        qdrantAfterPatch &&
        embedCallCount === embedsBeforePatch
    );

    // DELETE removes both
    const delRes = await request(app)
      .delete(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    const mongoAfterDel = await Document.findOne({ docId: doc.docId }).lean();
    record(
      'DELETE removes Qdrant points and MongoDB document',
      delRes.status === 200 && qdrantStore.points.size === 0 && mongoAfterDel === null
    );

    // Audit entries exist without document text
    const audits = await AuditLog.find({ action: /^document\./ }).lean();
    const auditActions = audits.map((a) => a.action).sort().join(',');
    const auditJson = JSON.stringify(audits);
    record(
      'Audit entries (upload, update, delete) exist without document text',
      auditActions === 'document.delete,document.update,document.upload' &&
        !auditJson.includes(docText)
    );

    // Logs contain no document text
    record('Application logs contain zero document text', !logOutput.includes(docText));
  } finally {
    await memDb.stop();
  }

  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.\n`);
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`verify-phase4b crashed: ${err.message}\n`);
  process.exit(1);
});
