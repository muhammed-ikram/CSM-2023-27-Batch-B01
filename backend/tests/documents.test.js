import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Document } from '../src/models/document.js';
import '../src/models/policy.js';
import '../src/models/user.js';
import { createDocumentService } from '../src/services/documents/documentService.js';
import { createPolicyService } from '../src/services/policy/index.js';
import { DEV_DEFAULT_SEED_PASSWORD, seedDatabase } from '../src/services/seed/seedService.js';
import { SidecarError } from '../src/services/sidecar.js';

function createFakeQdrantStore() {
  const points = new Map();
  let failNextSetPayload = false;

  return {
    points,
    setFailNextSetPayload(val) {
      failNextSetPayload = val;
    },
    client: {
      async upsert(_collection, { points: batch }) {
        for (const pt of batch) {
          points.set(pt.id, { id: pt.id, vector: pt.vector, payload: { ...pt.payload } });
        }
      },
      async setPayload(_collection, { payload, filter }) {
        if (failNextSetPayload) {
          failNextSetPayload = false;
          throw new Error('Simulated Qdrant setPayload failure');
        }
        const docId = filter?.must?.[0]?.match?.value;
        for (const pt of points.values()) {
          if (pt.payload.docId === docId) {
            pt.payload = { ...pt.payload, ...payload };
          }
        }
      },
      async delete(_collection, { filter }) {
        const docId = filter?.must?.[0]?.match?.value;
        for (const [id, pt] of points.entries()) {
          if (pt.payload.docId === docId) {
            points.delete(id);
          }
        }
      },
      async scroll(_collection, { filter }) {
        const docId = filter?.must?.[0]?.match?.value;
        const matched = [...points.values()].filter((pt) => pt.payload.docId === docId);
        return { points: matched, next_page_offset: null };
      },
    },
  };
}

describe('Admin document routes', () => {
  let memDb;
  let env;
  let qdrantStore;
  let sidecar;
  let embedSpy;
  let app;
  let tokens;

  beforeAll(async () => {
    memDb = await startMemoryDb(['User', 'Policy', 'AuditLog', 'Document']);
    env = loadEnv({
      NODE_ENV: 'test',
      JWT_SECRET: 'test-jwt-secret-must-be-32-chars-minimum!!',
      BCRYPT_ROUNDS: '4',
      LOGIN_RATE_LIMIT_MAX: '100',
      QDRANT_COLLECTION: 'test_unit_docs',
      MAX_UPLOAD_MB: '5',
    });
  });

  afterAll(async () => {
    await memDb.stop();
  });

  beforeEach(async () => {
    await memDb.clear();
    await seedDatabase({ env });

    qdrantStore = createFakeQdrantStore();
    sidecar = {
      parseFile: vi.fn(async ({ filename, buffer }) => ({
        filename,
        extension: filename.split('.').pop() || 'txt',
        text: buffer.toString('utf8'),
        pages: [{ page: 1, text: buffer.toString('utf8') }],
        metadata: { pageCount: 1, warnings: [] },
      })),
      chunkPages: vi.fn(async ({ pages }) => ({
        chunks: [
          { index: 0, text: pages[0].text, page: 1, heading: 'Overview', tokenEstimate: 10 },
          { index: 1, text: `${pages[0].text} (part 2)`, page: 1, heading: 'Overview', tokenEstimate: 12 },
        ],
      })),
    };

    const mockProvider = createMockEmbeddingProvider();
    embedSpy = vi.spyOn(mockProvider, 'embed');

    const policyService = createPolicyService();
    const documentService = createDocumentService({
      env,
      sidecar,
      embeddingProvider: mockProvider,
      qdrant: qdrantStore.client,
    });

    app = createApp({ env, policyService, documentService });

    tokens = {};
    for (const [roleKey, email] of [
      ['admin', 'admin@nimbus.example'],
      ['manager', 'manager.eng@nimbus.example'],
      ['employee', 'employee.eng@nimbus.example'],
      ['intern', 'intern.eng@nimbus.example'],
    ]) {
      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email, password: DEV_DEFAULT_SEED_PASSWORD });
      tokens[roleKey] = loginRes.body.token;
    }
  });

  it('enforces 401 unauthenticated and 403 for non-admin roles on all document routes', async () => {
    const endpoints = [
      ['get', '/api/admin/documents'],
      ['get', '/api/admin/documents/some-id'],
      ['get', '/api/admin/documents/some-id/chunks'],
      ['patch', '/api/admin/documents/some-id'],
      ['delete', '/api/admin/documents/some-id'],
    ];

    for (const [method, url] of endpoints) {
      const unauth = await request(app)[method](url);
      expect(unauth.status).toBe(401);

      for (const role of ['intern', 'employee', 'manager']) {
        const forbidden = await request(app)
          [method](url)
          .set('Authorization', `Bearer ${tokens[role]}`);
        expect(forbidden.status).toBe(403);
      }
    }

    const unauthPost = await request(app).post('/api/admin/documents');
    expect(unauthPost.status).toBe(401);
    for (const role of ['intern', 'employee', 'manager']) {
      const forbiddenPost = await request(app)
        .post('/api/admin/documents')
        .set('Authorization', `Bearer ${tokens[role]}`);
      expect(forbiddenPost.status).toBe(403);
    }
  });

  it('uploads, sanitizes filename, rejects duplicate sha256, previews chunks, patches atomically, and deletes', async () => {
    const secretContent = 'UNIQUE_CONFIDENTIAL_CONTENT_XYZ_42';

    // 1. Upload with traversal filename
    const uploadRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'Engineering')
      .field('classification', 'internal')
      .field('title', 'Runbook')
      .attach('file', Buffer.from(secretContent), '..\\..\\evil.docx');

    expect(uploadRes.status).toBe(201);
    const doc = uploadRes.body.document;
    expect(doc.filename).toBe('evil.docx');
    expect(doc.department).toBe('Engineering');
    expect(doc.classification_level).toBe(1);
    expect(doc.chunkCount).toBe(2);
    expect(doc.pageCount).toBe(1);
    expect(doc.status).toBe('ready');
    expect(qdrantStore.points.size).toBe(2);

    // 2. Duplicate sha256 returns 409
    const dupRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'Engineering')
      .field('classification', '1')
      .attach('file', Buffer.from(secretContent), 'copy.docx');
    expect(dupRes.status).toBe(409);

    // 3. List & Get & Chunks preview
    const listRes = await request(app)
      .get('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.documents).toHaveLength(1);

    const getRes = await request(app)
      .get(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.document.docId).toBe(doc.docId);

    const chunksRes = await request(app)
      .get(`/api/admin/documents/${doc.docId}/chunks?page=1&limit=1`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(chunksRes.status).toBe(200);
    expect(chunksRes.body.total).toBe(2);
    expect(chunksRes.body.chunks).toHaveLength(1);
    expect(chunksRes.body.chunks[0].chunkIndex).toBe(0);

    // 4. PATCH failure in Qdrant leaves Mongo unchanged
    embedSpy.mockClear();
    qdrantStore.setFailNextSetPayload(true);
    const failPatch = await request(app)
      .patch(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ classification: 'confidential' });
    expect(failPatch.status).toBe(500);
    const afterFailDoc = await Document.findOne({ docId: doc.docId }).lean();
    expect(afterFailDoc.classification_level).toBe(1);

    // 5. PATCH success updates both Qdrant and Mongo with NO embedding calls
    const okPatch = await request(app)
      .patch(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ classification: 'confidential', department: 'HR' });
    expect(okPatch.status).toBe(200);
    expect(okPatch.body.document.classification_level).toBe(2);
    expect(okPatch.body.document.department).toBe('HR');
    expect(embedSpy).not.toHaveBeenCalled();
    for (const pt of qdrantStore.points.values()) {
      expect(pt.payload.classification_level).toBe(2);
      expect(pt.payload.department).toBe('HR');
    }

    // 6. DELETE removes both Qdrant points and Mongo doc
    const delRes = await request(app)
      .delete(`/api/admin/documents/${doc.docId}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(delRes.status).toBe(200);
    expect(qdrantStore.points.size).toBe(0);
    expect(await Document.findOne({ docId: doc.docId })).toBeNull();

    // 7. Audit logs exist for upload, update, delete and NEVER contain document text
    const audits = await AuditLog.find({ action: /^document\./ }).lean();
    expect(audits.map((a) => a.action).sort()).toEqual([
      'document.delete',
      'document.update',
      'document.upload',
    ]);
    const serializedAudits = JSON.stringify(audits);
    expect(serializedAudits).not.toContain(secretContent);
  });

  it('marks failed upload as status=failed and replaces it on retry', async () => {
    sidecar.parseFile.mockRejectedValueOnce(
      new SidecarError(422, 'corrupt_file', 'DOCX file is corrupt or unreadable.')
    );

    const payload = Buffer.from('retryable-file-bytes');
    const failRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'HR')
      .field('classification', '0')
      .attach('file', payload, 'retry.txt');

    expect(failRes.status).toBe(422);
    const failedDoc = await Document.findOne({}).lean();
    expect(failedDoc.status).toBe('failed');
    expect(failedDoc.errorMessage).toContain('corrupt');

    // Retry same sha256 replaces the failed record
    const okRes = await request(app)
      .post('/api/admin/documents')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .field('department', 'HR')
      .field('classification', '0')
      .attach('file', payload, 'retry.txt');

    expect(okRes.status).toBe(201);
    const allDocs = await Document.find({}).lean();
    expect(allDocs).toHaveLength(1);
    expect(allDocs[0].status).toBe('ready');
  });
});
