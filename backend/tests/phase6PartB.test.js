import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { loadEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { AuditLog } from '../src/models/auditLog.js';
import { Policy } from '../src/models/policy.js';
import '../src/models/session.js';
import '../src/models/sessionAttachment.js';
import { Trace } from '../src/models/trace.js';
import '../src/models/vaultEntry.js';
import { PIPELINE_STAGES, createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { buildMessagesFromMasked } from '../src/pipeline/stages/buildPrompt.js';
import { createDetectionService } from '../src/services/detection/detectionService.js';
import { createPolicyService } from '../src/services/policy/policyService.js';
import { createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';

const TEST_MASTER_KEY = randomBytes(32).toString('base64');

function createSimpleDetector(patterns) {
  return {
    detect: vi.fn(async ({ text }) => {
      const entities = [];
      for (const { type, regex, detector = 'regex', confidence = 0.95 } of patterns) {
        const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
        let m;
        while ((m = re.exec(text)) !== null) {
          const start = Array.from(text.slice(0, m.index)).length;
          const end = start + Array.from(m[0]).length;
          entities.push({ type, start, end, detector, confidence });
        }
      }
      return { entities, mode: 'full' };
    }),
  };
}

const DEFAULT_PATTERNS = [
  { type: 'EMAIL', regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
  { type: 'AADHAAR', regex: /\b\d{4}\s\d{4}\s\d{4}\b/g },
  { type: 'PERSON', regex: /\b(?:Priya Sharma|Rohan Mehta|Unknown Stranger)\b/g, detector: 'ner', confidence: 0.85 },
  { type: 'AMOUNT', regex: /INR\s[\d,]+/g },
];

describe('Phase 6 Part B: Pipeline Orchestrator & Fail-Closed Rules', () => {
  let mongo;
  let env;
  let policyService;
  let vaultStack;

  beforeAll(async () => {
    mongo = await startMemoryDb(['Policy', 'Session', 'VaultEntry', 'SessionAttachment', 'Trace', 'AuditLog']);
    env = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock', EMBEDDING_PROVIDER: 'mock' });
  });

  afterAll(async () => {
    await mongo.stop();
  });

  beforeEach(async () => {
    await mongo.clear();
    await Policy.create(buildDefaultPolicy());
    policyService = createPolicyService();
    vaultStack = createVaultStack({ masterKey: TEST_MASTER_KEY, ttlHours: 24 });
  });

  function buildFakeQdrant(docs) {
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
            score: d.score ?? 0.85,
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
      }),
    };
  }

  it('runs all 12 stages in exact order, emits events live, and persists sanitized trace + audit', async () => {
    const docs = [
      {
        docId: 'doc-pub',
        title: 'Company Handbook',
        department: 'all',
        classification_level: 0,
        text: 'Contact Rohan Mehta at hr@nimbus.example for onboarding.',
        score: 0.9,
      },
      {
        docId: 'doc-conf',
        title: 'Salary Bands',
        department: 'HR',
        classification_level: 2,
        text: 'Principal salary is INR 45,00,000.',
        score: 0.95,
      },
    ];

    const sidecar = createSimpleDetector(DEFAULT_PATTERNS);
    const detection = createDetectionService({
      sidecarClient: sidecar,
      getActiveDictionaryTerms: async () => [],
      env,
    });
    const embeddingProvider = createMockEmbeddingProvider(768);
    const retrieval = createRetrievalService({
      env,
      embeddingProvider,
      qdrant: buildFakeQdrant(docs),
      getActivePolicy: policyService.getActivePolicy,
    });

    const adapterCalls = [];
    const getAdapter = (tier) => {
      const inner = createMockLlmAdapter(tier, { mode: 'echo_context' });
      return {
        ...inner,
        generate: async (args) => {
          adapterCalls.push(args);
          return inner.generate(args);
        },
      };
    };

    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection,
      embeddingProvider,
      retrieval,
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter,
    });

    const emitted = [];
    const res = await orchestrator.runPipeline({
      user: { id: 'u-intern', name: 'Intern Eng', role: 'intern', department: 'Engineering' },
      message: 'Hi, I am Priya Sharma. Who handles onboarding?',
      emit: (stageResult) => emitted.push(stageResult),
    });

    expect(res.ok).toBe(true);
    expect(res.traceSaved).toBe(true);
    expect(emitted.map((s) => s.stage)).toEqual([...PIPELINE_STAGES]);
    expect(emitted.every((s) => s.status === 'ok' && typeof s.durationMs === 'number')).toBe(true);

    // Adapter never saw raw names or emails
    const serializedInput = JSON.stringify(adapterCalls[0].messages);
    expect(serializedInput).not.toContain('Priya Sharma');
    expect(serializedInput).not.toContain('Rohan Mehta');
    expect(serializedInput).not.toContain('hr@nimbus.example');

    // Non-admin retrieve output has NO blockedChunks
    const retrieveStage = emitted.find((s) => s.stage === 'retrieve');
    expect(retrieveStage.output).not.toHaveProperty('blockedChunks');

    // Persisted trace has no raw prompt, no answer, no raw chunk text
    const stored = await Trace.findOne({ traceId: res.traceId }).lean();
    expect(stored).toBeTruthy();
    const rawJson = JSON.stringify(stored);
    expect(rawJson).not.toContain('Priya Sharma');
    expect(rawJson).not.toContain('Rohan Mehta');
    expect(rawJson).not.toContain('hr@nimbus.example');

    const audit = await AuditLog.findOne({ action: 'chat.request', traceId: res.traceId }).lean();
    expect(audit).toBeTruthy();
    expect(audit.meta.outcome).toBe('ok');
  });

  it('FAIL-CLOSED: sidecar /detect failure stops pipeline and adapter is called 0 times', async () => {
    const failingSidecar = {
      detect: vi.fn(async () => {
        const err = new Error('Sidecar down');
        err.code = 'SIDECAR_UNREACHABLE';
        err.statusCode = 502;
        throw err;
      }),
    };
    const adapterSpy = vi.fn();
    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection: createDetectionService({
        sidecarClient: failingSidecar,
        getActiveDictionaryTerms: async () => [],
        env,
      }),
      embeddingProvider: createMockEmbeddingProvider(768),
      retrieval: createRetrievalService({
        env,
        qdrant: buildFakeQdrant([]),
        getActivePolicy: policyService.getActivePolicy,
      }),
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: () => ({
        id: 'spy',
        tier: 'small',
        provider: 'mock',
        model: 'spy',
        selfHosted: true,
        generate: adapterSpy,
      }),
    });

    const res = await orchestrator.runPipeline({
      user: { id: 'u-1', name: 'Emp', role: 'employee', department: 'Engineering' },
      message: 'Hello world',
    });

    expect(res.ok).toBe(false);
    expect(res.error.code).toBe('SIDECAR_UNREACHABLE');
    expect(adapterSpy).not.toHaveBeenCalled();
  });

  it('FAIL-CLOSED: output_scan failure returns no answer; build_prompt rejects raw strings; persist failure still returns answer with traceSaved: false', async () => {
    // 1. build_prompt structurally rejects raw strings
    expect(() =>
      buildMessagesFromMasked({ maskedPrompt: 'raw string not MaskedText' })
    ).toThrow(TypeError);

    // 2. output_scan failure returns no answer
    let detectCalls = 0;
    const failOnOutputSidecar = {
      detect: vi.fn(async () => {
        detectCalls += 1;
        // 1st call is message detect; fail on output_scan (2nd call when no chunks)
        if (detectCalls >= 2) {
          const err = new Error('Output scan sidecar error');
          err.code = 'SIDECAR_ERROR';
          err.statusCode = 502;
          throw err;
        }
        return { entities: [], mode: 'full' };
      }),
    };

    const orchFailScan = createPipelineOrchestrator({
      env,
      vaultStack,
      detection: createDetectionService({
        sidecarClient: failOnOutputSidecar,
        getActiveDictionaryTerms: async () => [],
        env,
      }),
      embeddingProvider: createMockEmbeddingProvider(768),
      retrieval: createRetrievalService({
        env,
        qdrant: buildFakeQdrant([]),
        getActivePolicy: policyService.getActivePolicy,
      }),
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: (tier) => createMockLlmAdapter(tier),
    });

    const scanRes = await orchFailScan.runPipeline({
      user: { id: 'u-1', name: 'Emp', role: 'employee', department: 'Engineering' },
      message: 'Simple question',
    });
    expect(scanRes.ok).toBe(false);
    expect(scanRes.answer).toBeUndefined();

    // 3. persist failure still returns answer with traceSaved: false
    const failingTraceModel = {
      create: vi.fn(async () => {
        throw new Error('Mongo write failed');
      }),
    };
    const orchFailPersist = createPipelineOrchestrator({
      env,
      vaultStack,
      detection: createDetectionService({
        sidecarClient: createSimpleDetector(DEFAULT_PATTERNS),
        getActiveDictionaryTerms: async () => [],
        env,
      }),
      embeddingProvider: createMockEmbeddingProvider(768),
      retrieval: createRetrievalService({
        env,
        qdrant: buildFakeQdrant([]),
        getActivePolicy: policyService.getActivePolicy,
      }),
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: (tier) => createMockLlmAdapter(tier),
      TraceModel: failingTraceModel,
    });

    const persistRes = await orchFailPersist.runPipeline({
      user: { id: 'u-1', name: 'Emp', role: 'employee', department: 'Engineering' },
      message: 'Hello persist test',
    });
    expect(persistRes.ok).toBe(true);
    expect(typeof persistRes.answer).toBe('string');
    expect(persistRes.answer.length).toBeGreaterThan(0);
    expect(persistRes.traceSaved).toBe(false);
  });

  it('output_scan remasks vault leaks, redacts unknown structured IDs, ignores placeholders, and marks unknown PERSON unverified', async () => {
    const sidecar = createSimpleDetector(DEFAULT_PATTERNS);
    const detection = createDetectionService({
      sidecarClient: sidecar,
      getActiveDictionaryTerms: async () => [],
      env,
    });
    const docs = [
      {
        docId: 'doc-1',
        title: 'Directory',
        department: 'all',
        classification_level: 0,
        text: 'Contact hr@nimbus.example for help.',
        score: 0.9,
      },
    ];
    // Mock LLM returns:
    // - valid placeholder <PERSON_1> (from user input, should NOT be flagged)
    // - leaked vault email hr@nimbus.example (should be remasked to <EMAIL_1>, then masked for intern)
    // - fabricated Aadhaar 1234 5678 9012 (should become [REDACTED_AADHAAR])
    // - unknown PERSON Unknown Stranger (should be unverified and left in text)
    const leakyAdapter = () =>
      createMockLlmAdapter('small', {
        fixedResponse:
          'Hi <PERSON_1>, email hr@nimbus.example, fake ID 1234 5678 9012, met Unknown Stranger.',
      });

    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection,
      embeddingProvider: createMockEmbeddingProvider(768),
      retrieval: createRetrievalService({
        env,
        qdrant: buildFakeQdrant(docs),
        getActivePolicy: policyService.getActivePolicy,
      }),
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: leakyAdapter,
    });

    const res = await orchestrator.runPipeline({
      user: { id: 'u-intern', name: 'Intern', role: 'intern', department: 'Engineering' },
      message: 'My name is Priya Sharma',
    });

    expect(res.ok).toBe(true);
    const scanStage = res.stages.find((s) => s.stage === 'output_scan');
    expect(scanStage.output.counts).toEqual({
      remasked: 1,
      redacted: 1,
      unverified: 1,
      total: 3,
    });
    // Own-input <PERSON_1> revealed for intern; retrieved hr@nimbus.example remasked -> kept as <EMAIL_1> for intern;
    // fabricated Aadhaar redacted; unknown PERSON left untouched
    expect(res.answer).toContain('Priya Sharma');
    expect(res.answer).toContain('<EMAIL_1>');
    expect(res.answer).not.toContain('hr@nimbus.example');
    expect(res.answer).toContain('[REDACTED_AADHAAR]');
    expect(res.answer).not.toContain('1234 5678 9012');
    expect(res.answer).toContain('Unknown Stranger');
  });

  it('honours AbortSignal, stops before next stage, and persists trace with status aborted', async () => {
    const controller = new AbortController();
    const adapterSpy = vi.fn();

    const orchestrator = createPipelineOrchestrator({
      env,
      vaultStack,
      detection: createDetectionService({
        sidecarClient: createSimpleDetector(DEFAULT_PATTERNS),
        getActiveDictionaryTerms: async () => [],
        env,
      }),
      embeddingProvider: createMockEmbeddingProvider(768),
      retrieval: createRetrievalService({
        env,
        qdrant: buildFakeQdrant([]),
        getActivePolicy: policyService.getActivePolicy,
      }),
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: () => ({
        id: 'spy',
        tier: 'small',
        provider: 'mock',
        model: 'spy',
        selfHosted: true,
        generate: adapterSpy,
      }),
    });

    const res = await orchestrator.runPipeline({
      user: { id: 'u-1', name: 'Emp', role: 'employee', department: 'Engineering' },
      message: 'Cancel me after mask',
      signal: controller.signal,
      emit: (stageResult) => {
        if (stageResult.stage === 'mask') {
          controller.abort();
        }
      },
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe('aborted');
    expect(adapterSpy).not.toHaveBeenCalled();

    const stored = await Trace.findOne({ traceId: res.traceId }).lean();
    expect(stored).toBeTruthy();
    expect(stored.status).toBe('aborted');
  });
});
