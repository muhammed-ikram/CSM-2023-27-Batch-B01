import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { loadEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import {
  AdapterAuthError,
  AdapterRateLimitError,
  AdapterTimeoutError,
  createGeminiLlmAdapter,
  createHfSpaceLlmAdapter,
  createMockLlmAdapter,
  getAdapter,
} from '../src/adapters/llm/index.js';
import {
  computeCost,
  computeEscalationCost,
  computeHeuristicComplexity,
  computeSensitivity,
  loadRouterWeights,
  routePrompt,
  runWithEscalation,
  scoreWithClassifier,
} from '../src/services/routing/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

async function main() {
  const results = [];
  function record(name, ok, detail = '') {
    const tag = ok ? 'PASS' : 'FAIL';
    process.stdout.write(`[${tag}] ${name}${detail ? ` — ${detail}` : ''}\n`);
    results.push({ name, ok });
  }

  // 1. Adapter contract (mock, Gemini mocked, HF Space mocked)
  {
    let logBuf = '';
    const testLogger = pino(
      { level: 'debug' },
      new Writable({
        write(chunk, _enc, cb) {
          logBuf += chunk.toString('utf8');
          cb();
        },
      })
    );
    const secretPrompt = 'SECRET_VERIFY5_PROMPT_DO_NOT_LOG';
    const secretToken = 'hf_secret_verify5_token';

    const mockRes = await createMockLlmAdapter('small').generate({
      messages: [{ role: 'user', content: 'Hello <PERSON_1>' }],
      maxTokens: 20,
    });
    let mockTimeoutOk = false;
    try {
      await createMockLlmAdapter('small', { simulateTimeout: true }).generate({
        messages: [{ role: 'user', content: 'hi' }],
      });
    } catch (e) {
      mockTimeoutOk = e instanceof AdapterTimeoutError;
    }

    let gCalls = 0;
    const gemini = createGeminiLlmAdapter({
      tier: 'medium',
      model: 'gemini-2.5-flash-lite',
      maxRetries: 2,
      sleep: async () => {},
      logger: testLogger,
      client: {
        models: {
          async generateContent() {
            gCalls += 1;
            if (gCalls === 1) {
              const e = new Error(`429 ${secretPrompt}`);
              e.status = 429;
              throw e;
            }
            return {
              text: 'Gemini answer text.',
              usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 12, thoughtsTokenCount: 18 },
            };
          },
        },
      },
    });
    const gRes = await gemini.generate({
      messages: [{ role: 'user', content: secretPrompt }],
      maxTokens: 80,
    });

    let g429Typed = false;
    try {
      await createGeminiLlmAdapter({
        tier: 'large',
        model: 'gemini-2.5-flash',
        maxRetries: 0,
        logger: testLogger,
        client: {
          models: {
            async generateContent() {
              const e = new Error(`429 ${secretPrompt}`);
              e.status = 429;
              throw e;
            },
          },
        },
      }).generate({ messages: [{ role: 'user', content: secretPrompt }] });
    } catch (e) {
      g429Typed = e instanceof AdapterRateLimitError && !e.message.includes(secretPrompt);
    }

    let hfCalls = 0;
    const hf = createHfSpaceLlmAdapter({
      url: 'https://demo.hf.space',
      token: secretToken,
      coldStartDelayMs: 0,
      sleep: async () => {},
      logger: testLogger,
      fetchImpl: async () => {
        hfCalls += 1;
        if (hfCalls === 1) return { ok: false, status: 503, json: async () => ({}) };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            model: 'qwen-1.5b',
            choices: [{ message: { content: 'HF Space reply text.' } }],
            usage: { prompt_tokens: 15, completion_tokens: 8 },
          }),
        };
      },
    });
    const hfRes = await hf.generate({ messages: [{ role: 'user', content: secretPrompt }], maxTokens: 50 });

    let hfAuthTyped = false;
    try {
      await createHfSpaceLlmAdapter({
        url: 'https://demo.hf.space',
        token: secretToken,
        logger: testLogger,
        fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      }).generate({ messages: [{ role: 'user', content: 'hi' }] });
    } catch (e) {
      hfAuthTyped = e instanceof AdapterAuthError && !e.message.includes(secretToken);
    }

    const ok =
      mockRes.text.includes('<PERSON_1>') &&
      mockRes.text.length <= 80 &&
      mockTimeoutOk &&
      gCalls === 2 &&
      gRes.tokensIn === 30 &&
      gRes.tokensOut === 30 && // 12 + 18 thoughts
      g429Typed &&
      hfCalls === 2 &&
      hfRes.tokensIn === 15 &&
      hfRes.tokensOut === 8 &&
      hfAuthTyped &&
      !logBuf.includes(secretPrompt) &&
      !logBuf.includes(secretToken);
    record('1. Adapter contract (mock, Gemini, HF Space, thoughtsTokenCount, retries, typed errors, safe logs)', ok);
  }

  // 2. Registry
  {
    const mockEnv = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock' });
    const liveDefaultSmall = loadEnv({
      NODE_ENV: 'test',
      LLM_MODE: 'live',
      GEMINI_API_KEY: 'test-key',
      HF_SPACE_URL: '',
      HF_SPACE_TOKEN: '',
    });
    const liveHfSmall = loadEnv({
      NODE_ENV: 'test',
      LLM_MODE: 'live',
      GEMINI_API_KEY: 'test-key',
      HF_SPACE_URL: 'https://demo.hf.space',
      HF_SPACE_TOKEN: 'tok',
    });
    let failFastOk = false;
    try {
      getAdapter('large', { env: loadEnv({ NODE_ENV: 'test', LLM_MODE: 'live', GEMINI_API_KEY: '' }) });
    } catch {
      failFastOk = true;
    }

    const ok =
      getAdapter('small', { env: mockEnv }).provider === 'mock' &&
      getAdapter('large', { env: mockEnv }).provider === 'mock' &&
      getAdapter('medium', { env: liveDefaultSmall }).provider === 'gemini' &&
      getAdapter('medium', { env: liveDefaultSmall }).selfHosted === false &&
      getAdapter('small', { env: liveDefaultSmall }).provider === 'mock' &&
      getAdapter('small', { env: liveDefaultSmall }).selfHosted === true &&
      getAdapter('small', { env: liveHfSmall }).provider === 'hfspace' &&
      getAdapter('small', { env: liveHfSmall }).selfHosted === true &&
      failFastOk;
    record('2. Registry: mock/live modes, SMALL_TIER_PROVIDER defaults, selfHosted flags, fail-fast', ok);
  }

  // 3. Heuristic
  {
    const hSmall = computeHeuristicComplexity({ text: 'Fix grammar and define RBAC.' });
    const hMed = computeHeuristicComplexity({ text: 'Explain how NimbusFlow handles authentication.' });
    const hLarge = computeHeuristicComplexity({
      text: 'Analyze the root cause, compare trade-offs, and design a migration strategy??',
      attachmentCount: 2,
      retrievedChunkCount: 4,
    });
    const ok =
      hSmall.score >= 0 &&
      hSmall.score < 0.35 &&
      hSmall.taskType === 'rewrite' &&
      hMed.score >= 0.35 &&
      hMed.score < 0.7 &&
      hMed.taskType === 'explain' &&
      hLarge.score >= 0.7 &&
      hLarge.score <= 1.0 &&
      hLarge.taskType === 'plan';
    record('3. Heuristic complexity range, taskType, and [0, 1] clamping', ok);
  }

  // 4. Classifier parity with Python held-out predictions + mismatch fallback
  {
    const weights = loadRouterWeights();
    const embData = JSON.parse(
      await readFile(path.join(REPO_ROOT, 'data', 'eval', 'routing_embeddings.json'), 'utf8')
    );
    const pyPreds = JSON.parse(
      await readFile(path.join(REPO_ROOT, 'data', 'eval', 'routing_heldout_predictions.json'), 'utf8')
    );
    const vecById = new Map(embData.items.map((x) => [x.id, x.vector]));

    let maxDiff = 0;
    for (const item of pyPreds) {
      const nodeRes = scoreWithClassifier({
        embedding: vecById.get(item.id),
        expectedEmbeddingModel: weights.embeddingModel,
        expectedDim: weights.dim,
        weights,
      });
      for (const cls of ['small', 'medium', 'large']) {
        maxDiff = Math.max(maxDiff, Math.abs(nodeRes.probabilities[cls] - item.probabilities[cls]));
      }
    }

    const mismatch = scoreWithClassifier({
      embedding: [0.1, 0.2],
      expectedEmbeddingModel: 'different-model',
      expectedDim: 384,
      weights,
      logger: pino({ level: 'silent' }),
    });

    record(
      '4. Classifier Node probabilities match Python held-out predictions and mismatch falls back safely',
      Boolean(weights) && maxDiff < 1e-4 && mismatch.used === false && mismatch.score === null,
      `maxDiff=${maxDiff.toExponential(2)}`
    );
  }

  // 5. Policy weights & thresholds change tier
  {
    const env = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock' });
    const policy = buildDefaultPolicy();
    const prompt = 'Analyze root cause, compare trade-offs, and design a roadmap.';
    const d1 = routePrompt({ text: prompt, policy, env, weights: null });
    const p2 = structuredClone(policy);
    p2.routing.thresholds = { small: 0.35, medium: 0.99 };
    const d2 = routePrompt({ text: prompt, policy: p2, env, weights: null });
    record(
      '5. Policy weights & thresholds dynamically govern tier selection',
      d1.tier === 'large' && d2.tier === 'medium'
    );
  }

  // 6. Sensitivity exact values & forcing
  {
    const sAadhaar = computeSensitivity({ entities: [{ type: 'AADHAAR' }], threshold: 0.7 });
    const s3Persons = computeSensitivity({
      entities: [{ type: 'PERSON' }, { type: 'PERSON' }, { type: 'PERSON' }],
      threshold: 0.7,
    });
    const sConf = computeSensitivity({ retrievedChunks: [{ classification_level: 2 }], threshold: 0.7 });
    const sPub = computeSensitivity({ retrievedChunks: [{ classification_level: 0 }], threshold: 0.7 });
    const forcedDecision = routePrompt({
      text: 'Analyze root cause, compare trade-offs, and design a migration strategy.',
      entities: [{ type: 'AADHAAR' }],
      policy: buildDefaultPolicy(),
      env: loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock' }),
      weights: null,
    });
    record(
      '6. Sensitivity exact noisy-OR scores and forcing small even for high complexity',
      Math.abs(sAadhaar.score - 0.8) < 1e-6 &&
        sAadhaar.forced === true &&
        Math.abs(s3Persons.score - (1 - Math.pow(0.85, 3))) < 1e-6 &&
        s3Persons.forced === false &&
        Math.abs(sConf.score - 0.75) < 1e-6 &&
        sConf.forced === true &&
        sPub.score === 0 &&
        sPub.forced === false &&
        forcedDecision.tier === 'small' &&
        forcedDecision.sensitivity.forced === true
    );
  }

  // 7. Escalation triggers, forced block, large failure
  {
    const msgs = [{ role: 'user', content: 'Explain policy.' }];
    const triggers = [
      { simulateError: true },
      { simulateTimeout: true },
      { simulateEmpty: true },
      { fixedResponse: 'Short.' },
      { simulateRefusal: true },
    ];
    let allTriggersOk = true;
    for (const hook of triggers) {
      const r = await runWithEscalation({
        decision: { tier: 'small', sensitivity: { forced: false } },
        messages: msgs,
        getAdapterImpl: (t) => (t === 'small' ? createMockLlmAdapter('small', hook) : createMockLlmAdapter(t)),
      });
      if (r.failed || !r.escalated || r.finalTier !== 'medium' || r.attempts.length !== 2) {
        allTriggersOk = false;
      }
    }
    const forcedBlocked = await runWithEscalation({
      decision: { tier: 'small', sensitivity: { forced: true } },
      messages: msgs,
      getAdapterImpl: (t) =>
        t === 'small' ? createMockLlmAdapter('small', { simulateError: true }) : createMockLlmAdapter(t),
    });
    const largeFailed = await runWithEscalation({
      decision: { tier: 'large', sensitivity: { forced: false } },
      messages: msgs,
      getAdapterImpl: () => createMockLlmAdapter('large', { simulateTimeout: true }),
    });
    record(
      '7. Escalation triggers (error/timeout/empty/short/refusal), forced never leaves small, large fails cleanly',
      allTriggersOk &&
        forcedBlocked.failed === true &&
        forcedBlocked.finalTier === 'small' &&
        forcedBlocked.attempts.length === 1 &&
        largeFailed.failed === true &&
        largeFailed.finalTier === 'large' &&
        largeFailed.attempts.length === 1
    );
  }

  // 8. Cost arithmetic & escalated sum
  {
    const cSmall = computeCost({ tier: 'small', tokensIn: 1000, tokensOut: 500 });
    const cMed = computeCost({ tier: 'medium', tokensIn: 1000, tokensOut: 500 });
    const cLarge = computeCost({ tier: 'large', tokensIn: 1000, tokensOut: 500 });
    const cEsc = computeEscalationCost([
      { tier: 'small', tokensIn: 500, tokensOut: 10 },
      { tier: 'medium', tokensIn: 1000, tokensOut: 500 },
      { tier: 'large', tokensIn: 1000, tokensOut: 500 },
    ]);
    const ok =
      cSmall.actual === 0 &&
      Math.abs(cSmall.baseline - 0.002625) < 1e-8 &&
      Math.abs(cSmall.savings - 0.002625) < 1e-8 &&
      Math.abs(cMed.actual - 0.00045) < 1e-8 &&
      Math.abs(cMed.savings - 0.002175) < 1e-8 &&
      Math.abs(cLarge.actual - 0.002625) < 1e-8 &&
      cLarge.savings === 0 &&
      Math.abs(cEsc.actual - (0 + 0.00045 + 0.002625)) < 1e-8;
    record('8. Cost arithmetic for small/medium/large, savings, and summed escalated attempts', ok);
  }

  // 9. Regression: verify:phase2, verify:phase3 (includes Vitest), and verify:phase4b
  {
    let regOk = true;
    let regDetail = 'verify:phase2, verify:phase3 (incl. Vitest), verify:phase4b';
    for (const rel of ['scripts/verify-phase2.js', 'scripts/verify-phase3.js', 'scripts/verify-phase4b.js']) {
      const r = spawnSync(process.execPath, [path.join(BACKEND_ROOT, rel)], {
        cwd: BACKEND_ROOT,
        encoding: 'utf8',
      });
      if (r.status !== 0) {
        regOk = false;
        regDetail = `${rel} exited ${r.status}`;
        break;
      }
    }
    record('9. Regression: verify:phase2, verify:phase3, verify:phase4b, and Vitest pass', regOk, regDetail);
  }

  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.\n`);
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`verify-phase5 failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
