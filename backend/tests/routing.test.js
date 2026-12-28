import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { createMockLlmAdapter } from '../src/adapters/llm/index.js';
import {
  computeCost,
  computeEscalationCost,
  computeHeuristicComplexity,
  computeSensitivity,
  routePrompt,
  runWithEscalation,
  scoreWithClassifier,
} from '../src/services/routing/index.js';

describe('Routing, sensitivity, escalation, and cost', () => {
  it('heuristic complexity scores simple/medium/complex prompts in range and clamps to [0, 1]', () => {
    const simple = computeHeuristicComplexity({
      text: 'Fix grammar and shorten this sentence: He go to office.',
    });
    expect(simple.score).toBeLessThan(0.35);
    expect(simple.taskType).toBe('rewrite');

    const complex = computeHeuristicComplexity({
      text: 'Analyze the root cause of INC-2041, compare two architectures with trade-offs, and design a mitigation strategy?',
      attachmentCount: 2,
      retrievedChunkCount: 4,
    });
    expect(complex.score).toBeGreaterThanOrEqual(0.7);
    expect(complex.score).toBeLessThanOrEqual(1.0);
    expect(complex.taskType).toBe('plan');
  });

  it('classifier falls back gracefully on missing or mismatched weights without crashing', () => {
    const missing = scoreWithClassifier({
      embedding: [0.1, 0.2],
      expectedEmbeddingModel: 'gemini-embedding-001',
      expectedDim: 768,
      weights: null,
    });
    expect(missing.used).toBe(false);
    expect(missing.score).toBeNull();

    const mismatch = scoreWithClassifier({
      embedding: [0.1, 0.2],
      expectedEmbeddingModel: 'gemini-embedding-001',
      expectedDim: 768,
      weights: { embeddingModel: 'other-model', dim: 768, classes: ['small', 'medium', 'large'], coef: [], intercept: [] },
    });
    expect(mismatch.used).toBe(false);
    expect(mismatch.reason).toMatch(/mismatch/i);
  });

  it('sensitivity noisy-OR computes exact scores and forces small tier at threshold', () => {
    const oneAadhaar = computeSensitivity({ entities: [{ type: 'AADHAAR' }], threshold: 0.7 });
    expect(oneAadhaar.score).toBeCloseTo(0.8, 6);
    expect(oneAadhaar.forced).toBe(true);

    const threePersons = computeSensitivity({
      entities: [{ type: 'PERSON' }, { type: 'PERSON' }, { type: 'PERSON' }],
      threshold: 0.7,
    });
    expect(threePersons.score).toBeCloseTo(1 - Math.pow(0.85, 3), 6);
    expect(threePersons.forced).toBe(false);

    const oneConfChunk = computeSensitivity({
      retrievedChunks: [{ classification_level: 2 }],
      threshold: 0.7,
    });
    expect(oneConfChunk.score).toBeCloseTo(0.75, 6);
    expect(oneConfChunk.forced).toBe(true);

    const publicChunks = computeSensitivity({
      retrievedChunks: [{ classification_level: 0 }, { classification_level: 0 }],
      threshold: 0.7,
    });
    expect(publicChunks.score).toBe(0);
    expect(publicChunks.forced).toBe(false);
  });

  it('routePrompt respects policy weights/thresholds and forces small on high sensitivity even when complex', () => {
    const env = loadEnv({ NODE_ENV: 'test', LLM_MODE: 'mock' });
    const policy = buildDefaultPolicy();
    const complexPrompt =
      'Analyze root cause, compare trade-offs, and design a complete migration strategy.';

    const normal = routePrompt({ text: complexPrompt, policy, env, weights: null });
    expect(normal.tier).toBe('large');

    // Raising medium threshold to 0.95 shifts the same prompt to medium
    const customPolicy = structuredClone(policy);
    customPolicy.routing.thresholds = { small: 0.35, medium: 0.95 };
    const shifted = routePrompt({ text: complexPrompt, policy: customPolicy, env, weights: null });
    expect(shifted.tier).toBe('medium');

    // Sensitivity forces small even for complex prompt
    const forced = routePrompt({
      text: complexPrompt,
      entities: [{ type: 'AADHAAR' }],
      policy,
      env,
      weights: null,
    });
    expect(forced.tier).toBe('small');
    expect(forced.sensitivity.forced).toBe(true);
  });

  it('escalation triggers on error, timeout, empty, short, refusal; never escalates forced requests; fails cleanly on large', async () => {
    const messages = [{ role: 'user', content: 'Explain our leave policy.' }];

    for (const hook of [
      { simulateError: true },
      { simulateTimeout: true },
      { simulateEmpty: true },
      { fixedResponse: 'Too short.' },
      { simulateRefusal: true },
    ]) {
      const res = await runWithEscalation({
        decision: { tier: 'small', sensitivity: { forced: false } },
        messages,
        getAdapterImpl: (tier) =>
          tier === 'small' ? createMockLlmAdapter('small', hook) : createMockLlmAdapter(tier),
      });
      expect(res.failed).toBe(false);
      expect(res.escalated).toBe(true);
      expect(res.finalTier).toBe('medium');
      expect(res.attempts).toHaveLength(2);
    }

    // Forced request NEVER leaves small (errors still fail cleanly)
    const forcedFail = await runWithEscalation({
      decision: { tier: 'small', sensitivity: { forced: true } },
      messages,
      getAdapterImpl: (tier) =>
        tier === 'small'
          ? createMockLlmAdapter('small', { simulateError: true })
          : createMockLlmAdapter(tier),
    });
    expect(forcedFail.failed).toBe(true);
    expect(forcedFail.finalTier).toBe('small');
    expect(forcedFail.attempts).toHaveLength(1);

    // Forced request accepts valid non-empty short/refusal answers at the small ceiling
    const forcedShort = await runWithEscalation({
      decision: { tier: 'small', sensitivity: { forced: true } },
      messages,
      getAdapterImpl: (tier) =>
        tier === 'small'
          ? createMockLlmAdapter('small', { fixedResponse: 'No.' })
          : createMockLlmAdapter(tier),
    });
    expect(forcedShort.failed).toBe(false);
    expect(forcedShort.escalated).toBe(false);
    expect(forcedShort.finalTier).toBe('small');
    expect(forcedShort.response.text).toBe('No.');
    expect(forcedShort.attempts).toHaveLength(1);

    // Large failure has nowhere to escalate
    const largeFail = await runWithEscalation({
      decision: { tier: 'large', sensitivity: { forced: false } },
      messages,
      getAdapterImpl: () => createMockLlmAdapter('large', { simulateTimeout: true }),
    });
    expect(largeFail.failed).toBe(true);
    expect(largeFail.finalTier).toBe('large');
    expect(largeFail.attempts).toHaveLength(1);
  });

  it('cost calculation uses exact models.json prices, small=0, and sums escalated attempts', () => {
    // From config/models.json: small=0/0, medium=0.15/0.60, large=0.75/3.75 per 1M tokens
    const small = computeCost({ tier: 'small', tokensIn: 1000, tokensOut: 500 });
    expect(small.actual).toBe(0);
    expect(small.baseline).toBeCloseTo(0.002625, 8);
    expect(small.savings).toBeCloseTo(0.002625, 8);

    const med = computeCost({ tier: 'medium', tokensIn: 1000, tokensOut: 500 });
    expect(med.actual).toBeCloseTo(0.00045, 8);
    expect(med.baseline).toBeCloseTo(0.002625, 8);
    expect(med.savings).toBeCloseTo(0.002175, 8);

    const large = computeCost({ tier: 'large', tokensIn: 1000, tokensOut: 500 });
    expect(large.actual).toBeCloseTo(0.002625, 8);
    expect(large.savings).toBe(0);

    const esc = computeEscalationCost([
      { tier: 'small', tokensIn: 500, tokensOut: 20 },
      { tier: 'medium', tokensIn: 1000, tokensOut: 500 },
    ]);
    expect(esc.actual).toBeCloseTo(0.00045, 8);
  });
});
