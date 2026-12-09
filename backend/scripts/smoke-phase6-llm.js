/* eslint-disable no-console */
import { randomBytes } from 'node:crypto';
import { getEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { Policy } from '../src/models/policy.js';
import { createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { createDetectionService } from '../src/services/detection/detectionService.js';
import { createPolicyService } from '../src/services/policy/policyService.js';
import { getQdrantClient } from '../src/services/qdrant.js';
import { createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { checkSidecarHealth, createSidecarClient } from '../src/services/sidecar.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { createEmbeddingProvider } from '../src/adapters/embedding/index.js';
import { startMemoryDb } from './lib/memoryDb.js';

/**
 * Live LLM smoke test (run on request only).
 * Sends 3 real requests as employee.eng with LLM_MODE=live:
 *   1. A simple formatting prompt
 *   2. A company policy question
 *   3. A prompt containing a fake Verhoeff-valid Aadhaar number (must route to small + selfHosted: true)
 */
async function main() {
  const baseEnv = getEnv();
  const env = { ...baseEnv, LLM_MODE: 'live' };

  const sidecarHealth = await checkSidecarHealth();
  if (sidecarHealth.status !== 'ok') {
    console.error(`Sidecar not running at ${env.SIDECAR_URL}: ${sidecarHealth.error}`);
    process.exit(1);
  }

  // Quick Ollama/small-tier reachability check
  if (env.HF_SPACE_URL) {
    try {
      const probe = await fetch(env.HF_SPACE_URL, { signal: AbortSignal.timeout(3000) });
      if (!probe.ok && probe.status >= 500) {
        console.warn(`Warning: small-tier endpoint ${env.HF_SPACE_URL} returned HTTP ${probe.status}.`);
      }
    } catch {
      console.error(
        `Ollama / small-tier server is not reachable at ${env.HF_SPACE_URL}. Start Ollama first (e.g. "ollama serve") and re-run.`
      );
      process.exit(1);
    }
  }

  const mongo = await startMemoryDb(['Policy', 'DictionaryTerm', 'Session', 'VaultEntry', 'Trace', 'AuditLog']);

  try {
    await Policy.create(buildDefaultPolicy());
    const policyService = createPolicyService();
    const vaultStack = createVaultStack({
      masterKey: randomBytes(32).toString('base64'),
      ttlHours: 24,
    });
    const sidecarClient = createSidecarClient({ env });
    const detection = createDetectionService({ sidecarClient, env });
    const embeddingProvider = createEmbeddingProvider(env);
    const qdrant = getQdrantClient();
    const retrieval = createRetrievalService({
      env,
      embeddingProvider,
      qdrant,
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
    });

    const user = {
      id: 'smoke-emp-eng',
      name: 'Employee Eng',
      role: 'employee',
      department: 'Engineering',
    };

    const prompts = [
      {
        label: '1. Simple formatting prompt',
        message: 'Convert the following words to a bulleted list: alpha, beta, gamma.',
      },
      {
        label: '2. Company policy question',
        message: 'How many paid annual vacation days do Nimbus employees get each year?',
      },
      {
        label: '3. Fake Aadhaar prompt (must force small + selfHosted: true)',
        message: 'Please acknowledge receipt of my test Aadhaar number 2341 2341 2346 for KYC verification.',
        requireSmallSelfHosted: true,
      },
    ];

    for (const p of prompts) {
      console.log(`\n=== ${p.label} ===`);
      const res = await orchestrator.runPipeline({ user, message: p.message });
      if (!res.ok) {
        console.error(`FAILED: ${res.error?.code} - ${res.error?.message}`);
        continue;
      }
      const stagesSummary = res.stages.map((s) => `${s.stage}:${s.status}(${s.durationMs}ms)`).join(' -> ');
      console.log(`Stages: ${stagesSummary}`);
      console.log(
        `Tier: ${res.summary.tier} | Model: ${res.summary.model} | SelfHosted: ${res.summary.selfHosted} | Cost: $${res.summary.cost} (baseline $${res.summary.baselineCost})`
      );
      console.log(`Answer: ${res.answer}`);

      if (p.requireSmallSelfHosted) {
        if (res.summary.tier !== 'small' || res.summary.selfHosted !== true) {
          console.error(
            `ASSERTION FAILED: Expected tier=small and selfHosted=true, got tier=${res.summary.tier}, selfHosted=${res.summary.selfHosted}`
          );
          process.exitCode = 1;
        } else {
          console.log('CONFIRMED: Aadhaar prompt forced to tier=small with selfHosted=true.');
        }
      }
    }
  } finally {
    await mongo.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
