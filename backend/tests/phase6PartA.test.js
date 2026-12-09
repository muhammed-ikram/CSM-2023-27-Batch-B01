import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { loadEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { Session } from '../src/models/session.js';
import { SessionAttachment } from '../src/models/sessionAttachment.js';
import { Trace } from '../src/models/trace.js';
import { VaultEntry } from '../src/models/vaultEntry.js';
import { createDetectionService, segmentTextByCodePoints } from '../src/services/detection/detectionService.js';
import { MaskedText, isMaskedText, unwrapMaskedText } from '../src/services/masking/maskedText.js';
import { dryRunMaskText } from '../src/services/masking/maskService.js';
import { computeBlockReason, createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { toPersistable } from '../src/services/trace/sanitizer.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';

const TEST_MASTER_KEY = randomBytes(32).toString('base64');

describe('Phase 6 Part A: Support Pieces', () => {
  let mongo;

  beforeAll(async () => {
    mongo = await startMemoryDb(['Session', 'VaultEntry', 'SessionAttachment', 'Trace']);
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Session.deleteMany({}),
      VaultEntry.deleteMany({}),
      SessionAttachment.deleteMany({}),
      Trace.deleteMany({}),
    ]);
  });

  it('validates all Phase 6 environment variables with expected defaults', () => {
    const env = loadEnv({ NODE_ENV: 'test' });
    expect(env.CHAT_MAX_MESSAGE_CHARS).toBe(8000);
    expect(env.CHAT_MAX_OUTPUT_TOKENS).toBe(800);
    expect(env.CHAT_TIMEOUT_MS).toBe(180000);
    expect(env.CHAT_RATE_LIMIT_MAX).toBe(30);
    expect(env.CHAT_RATE_LIMIT_WINDOW_MINUTES).toBe(10);
    expect(env.CONTEXT_MAX_TOKENS).toBe(3000);
    expect(env.ATTACHMENT_MAX_CHARS).toBe(20000);
    expect(env.ATTACHMENT_MAX_PER_REQUEST).toBe(3);
    expect(env.ATTACHMENT_TTL_HOURS).toBe(24);
    expect(env.DETECT_SEGMENT_CHARS).toBe(45000);
    expect(env.TRACE_RETENTION_DAYS).toBe(30);
    expect(env.EMBED_QUERY_MASKED).toBe(true);
    expect(env.SHADOW_RETRIEVAL).toBe(true);
  });

  it('segments text by Unicode code points with emoji and non-Latin text near boundaries and shifts entity offsets accurately', async () => {
    // Emoji (🚀 = 1 code point, 2 UTF-16 units) + Devanagari + entity near boundary
    const prefix = 'नमस्ते 🚀🚀🚀 hello ';
    const entity1 = 'a@nimbus.example';
    const middle = ' мир 🎉🎉🎉 ';
    const entity2 = 'b@nimbus.example';
    const fullText = `${prefix}${entity1}${middle}${entity2} end`;

    // Force multiple segments right around emoji/non-Latin and entity boundaries
    const segs = segmentTextByCodePoints(fullText, 24);
    expect(segs.length).toBeGreaterThan(1);
    expect(segs.map((s) => s.text).join('')).toBe(fullText);

    // Mock sidecar that returns Unicode code-point offsets within each segment (just like Python)
    const mockSidecar = {
      detect: vi.fn(async ({ text }) => {
        const cps = Array.from(text);
        const entities = [];
        for (const target of [entity1, entity2]) {
          const idxUtf16 = text.indexOf(target);
          if (idxUtf16 !== -1) {
            const startCp = Array.from(text.slice(0, idxUtf16)).length;
            const endCp = startCp + Array.from(target).length;
            entities.push({
              type: 'EMAIL',
              start: startCp,
              end: endCp,
              text: cps.slice(startCp, endCp).join(''),
              detector: 'regex',
              confidence: 0.95,
            });
          }
        }
        return { entities, mode: 'full' };
      }),
    };

    const detection = createDetectionService({
      sidecarClient: mockSidecar,
      getActiveDictionaryTerms: async () => [{ term: 'Project Falcon', type: 'PROJECT_CODE' }],
      segmentChars: 24,
    });

    const detected = await detection.detectText(fullText);
    expect(detected.dictionaryCount).toBe(1);
    expect(detected.entities).toHaveLength(2);
    // Raw text must not be present on returned entities
    for (const e of detected.entities) {
      expect(e).not.toHaveProperty('text');
    }

    // Pass unchanged code-point offsets straight into maskText
    const stack = createVaultStack({ masterKey: TEST_MASTER_KEY, ttlHours: 24 });
    const masked = await stack.maskText({
      text: fullText,
      entities: detected.entities,
      sessionId: 'sess-unicode-1',
      origin: 'user_input',
    });

    expect(masked.maskedText).toContain('<EMAIL_1>');
    expect(masked.maskedText).toContain('<EMAIL_2>');
    expect(masked.maskedText).not.toContain(entity1);
    expect(masked.maskedText).not.toContain(entity2);
    expect(masked.maskedText).toContain('नमस्ते 🚀🚀🚀');
    expect(masked.maskedText).toContain('мир 🎉🎉🎉');
    expect(isMaskedText(masked.brandedText)).toBe(true);
    expect(unwrapMaskedText(masked.brandedText)).toBe(masked.maskedText);

    const demasked = await stack.demaskText({
      text: masked.maskedText,
      sessionId: 'sess-unicode-1',
      actor: 'test-user',
      unsafeRestoreAll: true,
    });
    expect(demasked.text).toBe(fullText);
  });

  it('supports read-only findExistingPlaceholder, owner-bound encryption, and session ownership', async () => {
    const stack = createVaultStack({ masterKey: TEST_MASTER_KEY, ttlHours: 24 });

    // Read-only lookup on empty vault returns null and never inserts
    const before = await stack.vault.findExistingPlaceholder({
      sessionId: 'sess-ro-1',
      type: 'EMAIL',
      value: 'alice@nimbus.example',
    });
    expect(before).toBeNull();
    expect(await VaultEntry.countDocuments({ sessionId: 'sess-ro-1' })).toBe(0);

    await stack.vault.getOrCreatePlaceholder({
      sessionId: 'sess-ro-1',
      type: 'EMAIL',
      value: 'alice@nimbus.example',
      origin: 'user_input',
    });

    const found = await stack.vault.findExistingPlaceholder({
      sessionId: 'sess-ro-1',
      type: 'EMAIL',
      value: 'ALICE@nimbus.example',
    });
    expect(found).toBe('<EMAIL_1>');

    // Owner-bound encryption round-trips only with matching ownerId and purpose
    const enc = stack.crypto.encryptOwned({
      ownerId: 'user-A',
      purpose: 'trace_prompt',
      plaintext: 'Secret prompt text',
    });
    expect(
      stack.crypto.decryptOwned({ ownerId: 'user-A', purpose: 'trace_prompt', encrypted: enc })
    ).toBe('Secret prompt text');
    expect(() =>
      stack.crypto.decryptOwned({ ownerId: 'user-B', purpose: 'trace_prompt', encrypted: enc })
    ).toThrow();
    expect(() =>
      stack.crypto.decryptOwned({ ownerId: 'user-A', purpose: 'attachment', encrypted: enc })
    ).toThrow();

    // Session ownership
    const created = await stack.vault.resolveOrCreateSession({ userId: 'user-A' });
    expect(created.created).toBe(true);
    const same = await stack.vault.resolveOrCreateSession({
      sessionId: created.sessionId,
      userId: 'user-A',
    });
    expect(same.sessionId).toBe(created.sessionId);
    expect(same.created).toBe(false);
    await expect(
      stack.vault.resolveOrCreateSession({ sessionId: created.sessionId, userId: 'user-B' })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('enforces structural MaskedText branding and dryRunMaskText writes nothing to vault', async () => {
    expect(() => new MaskedText('raw', Symbol('fake'))).toThrow(TypeError);
    expect(() => unwrapMaskedText('raw unmasked string')).toThrow(TypeError);
    expect(isMaskedText('raw')).toBe(false);

    const res = dryRunMaskText({
      text: 'Contact Alice and Alice at a@nimbus.example',
      entities: [
        { type: 'PERSON', start: 8, end: 13 },
        { type: 'PERSON', start: 18, end: 23 },
        { type: 'EMAIL', start: 27, end: 43 },
      ],
    });
    expect(res.maskedText).toBe('Contact <PERSON_1> and <PERSON_1> at <EMAIL_1>');
    expect(await VaultEntry.countDocuments({})).toBe(0);
  });

  it('supports precomputed queryVector in retrieveChunks and metadata-only shadowRetrieve', async () => {
    const policy = buildDefaultPolicy();
    const fakeQdrant = {
      query: vi.fn(async (_col, body) => {
        if (body.filter) {
          return {
            points: [
              {
                score: 0.9,
                payload: {
                  docId: 'd1',
                  title: 'Public Handbook',
                  page: 1,
                  heading: 'Intro',
                  text: 'Public info',
                  department: 'all',
                  classification_level: 0,
                },
              },
            ],
          };
        }
        // Unfiltered metadata-only query must explicitly exclude text
        expect(body.with_payload).toEqual({ exclude: ['text'] });
        return {
          points: [
            {
              score: 0.95,
              payload: {
                docId: 'd2',
                title: 'Salary Bands',
                page: 1,
                department: 'HR',
                classification_level: 2,
              },
            },
            {
              score: 0.9,
              payload: {
                docId: 'd1',
                title: 'Public Handbook',
                page: 1,
                department: 'all',
                classification_level: 0,
              },
            },
          ],
        };
      }),
    };

    const embedProvider = { embed: vi.fn() };
    const retrieval = createRetrievalService({
      qdrant: fakeQdrant,
      collection: 'company_docs',
      embeddingProvider: embedProvider,
      policy,
    });

    const user = { role: 'intern', department: 'Engineering' };
    const vec = [0.1, 0.2, 0.3];
    const { chunks } = await retrieval.retrieveChunks({ queryVector: vec, user, topK: 5 });
    expect(embedProvider.embed).not.toHaveBeenCalled();
    expect(chunks).toHaveLength(1);

    const blocked = await retrieval.shadowRetrieve({
      queryVector: vec,
      user,
      topK: 5,
      allowedChunks: chunks,
    });
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).not.toHaveProperty('text');
    expect(blocked[0].docId).toBe('d2');
    expect(blocked[0].reason).toContain('classification above clearance');
    expect(blocked[0].reason).toContain('department outside scope');

    const reasonOnlyClearance = computeBlockReason({
      chunk: { department: 'Engineering', classification_level: 2 },
      scope: { maxClassification: 0, departments: ['Engineering', 'all'] },
      policy,
    });
    expect(reasonOnlyClearance).toContain('classification above clearance');
    expect(reasonOnlyClearance).not.toContain('department');
  });

  it('drops non-allowlisted fields in toPersistable', () => {
    const detectStage = toPersistable({
      stage: 'detect',
      status: 'ok',
      input: { messageChars: 20, attachmentCount: 0, rawSecret: 'drop-me' },
      output: {
        originalPrompt: 'My Aadhaar is 1234',
        dictionaryTermsUsed: 3,
        entities: [
          { type: 'AADHAAR', start: 14, end: 18, detector: 'regex', confidence: 0.99, text: '1234' },
        ],
      },
      decisions: { reason: 'ok', leaked: 'no' },
      durationMs: 12,
    });
    expect(detectStage.output).not.toHaveProperty('originalPrompt');
    expect(detectStage.output.entities[0]).not.toHaveProperty('text');
    expect(detectStage.input).not.toHaveProperty('rawSecret');
    expect(detectStage.decisions).not.toHaveProperty('leaked');

    const maskCtxStage = toPersistable({
      stage: 'mask_context',
      status: 'ok',
      output: {
        contextTokens: 50,
        chunks: [{ docId: 'd1', title: 'T', maskedText: '<PERSON_1>', entityCount: 1, beforeText: 'RAW NAME' }],
        trimmed: [],
      },
      durationMs: 5,
    });
    expect(maskCtxStage.output.chunks[0]).not.toHaveProperty('beforeText');

    const demaskStage = toPersistable({
      stage: 'demask',
      status: 'ok',
      output: {
        role: 'admin',
        revealed: ['<PERSON_1>'],
        masked: [],
        redacted: [],
        unknown: [],
        answer: 'Secret decrypted answer',
      },
      durationMs: 3,
    });
    expect(demaskStage.output).not.toHaveProperty('answer');
  });

  it('supports echo_context mode in mock LLM adapter without affecting default mode', async () => {
    const echoAdapter = createMockLlmAdapter('small', { mode: 'echo_context' });
    const res = await echoAdapter.generate({
      messages: [
        { role: 'system', content: 'Rules here.\n\nCONTEXT:\n[Source: Doc A, page 1]\nHello <PERSON_1>' },
        { role: 'user', content: 'Question?' },
      ],
      maxTokens: 200,
    });
    expect(res.text).toBe('[Source: Doc A, page 1]\nHello <PERSON_1>');

    const defaultAdapter = createMockLlmAdapter('medium');
    const defRes = await defaultAdapter.generate({
      messages: [{ role: 'user', content: 'Hi <PERSON_1>' }],
      maxTokens: 200,
    });
    expect(defRes.text).toContain('[mock:medium]');
    expect(defRes.text).toContain('<PERSON_1>');
  });
});
