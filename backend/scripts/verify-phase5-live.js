import { getEnv } from '../src/config/env.js';
import { getAdapter, resolveSmallTierProvider } from '../src/adapters/llm/index.js';
import { computeCost, loadRouterWeights } from '../src/services/routing/index.js';

async function main() {
  const baseEnv = getEnv();
  const liveEnv = { ...baseEnv, LLM_MODE: 'live' };

  // Confirm router_weights.json matches runtime embedding model and dimension
  const weights = loadRouterWeights();
  const expectedModel =
    baseEnv.EMBEDDING_PROVIDER === 'gemini'
      ? baseEnv.EMBEDDING_MODEL
      : `mock-embedding-${baseEnv.EMBEDDING_DIM}`;
  if (!weights || weights.embeddingModel !== expectedModel || weights.dim !== baseEnv.EMBEDDING_DIM) {
    process.stderr.write(
      `FAIL: router_weights.json (${weights?.embeddingModel}/${weights?.dim}) does not match ` +
        `runtime embedding config (${expectedModel}/${baseEnv.EMBEDDING_DIM}).\n`
    );
    process.exit(1);
  }
  process.stdout.write(
    `[PASS] router_weights.json matches runtime embedding config (${weights.embeddingModel}, dim=${weights.dim})\n\n`
  );

  const prompt = [{ role: 'user', content: 'Reply with exactly one short sentence: Sentinel live check OK.' }];

  // 1. Medium Gemini
  const medAdapter = getAdapter('medium', { env: liveEnv });
  const medRes = await medAdapter.generate({ messages: prompt, maxTokens: 60, temperature: 0 });
  const medCost = computeCost({ tier: 'medium', tokensIn: medRes.tokensIn, tokensOut: medRes.tokensOut });
  process.stdout.write(
    `[PASS] medium | model=${medRes.model} | tokensIn=${medRes.tokensIn} tokensOut=${medRes.tokensOut} | ` +
      `latency=${medRes.latencyMs}ms | cost=$${medCost.actual.toFixed(6)} (savings=$${medCost.savings.toFixed(6)})\n`
  );

  // 2. Large Gemini
  const largeAdapter = getAdapter('large', { env: liveEnv });
  const largeRes = await largeAdapter.generate({ messages: prompt, maxTokens: 60, temperature: 0 });
  const largeCost = computeCost({ tier: 'large', tokensIn: largeRes.tokensIn, tokensOut: largeRes.tokensOut });
  process.stdout.write(
    `[PASS] large  | model=${largeRes.model} | tokensIn=${largeRes.tokensIn} tokensOut=${largeRes.tokensOut} | ` +
      `latency=${largeRes.latencyMs}ms | cost=$${largeCost.actual.toFixed(6)} (savings=$${largeCost.savings.toFixed(6)})\n`
  );

  // 3. Small tier (only if its live provider is not mock)
  const smallProvider = resolveSmallTierProvider(liveEnv);
  if (smallProvider === 'mock') {
    process.stdout.write(
      '[SKIPPED] small | small tier provider is mock (deploy space/ and set HF_SPACE_URL to test live small tier)\n'
    );
  } else {
    const smallAdapter = getAdapter('small', { env: liveEnv });
    const smallRes = await smallAdapter.generate({ messages: prompt, maxTokens: 60, temperature: 0 });
    const smallCost = computeCost({ tier: 'small', tokensIn: smallRes.tokensIn, tokensOut: smallRes.tokensOut });
    process.stdout.write(
      `[PASS] small  | model=${smallRes.model} | tokensIn=${smallRes.tokensIn} tokensOut=${smallRes.tokensOut} | ` +
        `latency=${smallRes.latencyMs}ms | cost=$${smallCost.actual.toFixed(6)} (savings=$${smallCost.savings.toFixed(6)})\n`
    );
  }

  process.stdout.write('\nLive Phase 5 verification passed.\n');
}

main().catch((err) => {
  process.stderr.write(`verify-phase5-live failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
