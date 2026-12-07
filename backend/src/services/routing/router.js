import { getEnv } from '../../config/env.js';
import { logger as defaultLogger } from '../../config/logger.js';
import { buildDefaultPolicy } from '../../config/policyDefaults.js';
import { resolveSmallTierProvider } from '../../adapters/llm/registry.js';
import { scoreWithClassifier } from './classifier.js';
import { computeHeuristicComplexity } from './heuristic.js';
import { computeSensitivity } from './sensitivity.js';

/**
 * Map a blended complexity score to a tier using policy thresholds.
 * @param {number} score
 * @param {{ small: number, medium: number }} thresholds
 * @returns {'small' | 'medium' | 'large'}
 */
export function mapScoreToTier(score, thresholds) {
  if (score < thresholds.small) return 'small';
  if (score < thresholds.medium) return 'medium';
  return 'large';
}

/**
 * Determine whether the given tier is self-hosted under current env config.
 * @param {'small' | 'medium' | 'large'} tier
 * @param {ReturnType<typeof getEnv>} env
 * @returns {boolean}
 */
function isTierSelfHosted(tier, env) {
  if (env.LLM_MODE === 'mock') return true;
  if (tier === 'small') {
    const provider = resolveSmallTierProvider(env);
    return provider === 'hfspace' || provider === 'mock';
  }
  return false;
}

/**
 * Route a prompt to small, medium, or large tier combining heuristic complexity,
 * embedding classifier probabilities, policy weights/thresholds, and sensitivity forcing.
 *
 * @param {{
 *   text: string,
 *   embedding?: number[] | null,
 *   attachmentCount?: number,
 *   retrievedChunks?: Array<{ classification_level?: number }>,
 *   entities?: Array<{ type: string }>,
 *   policy?: Record<string, any>,
 *   env?: ReturnType<typeof getEnv>,
 *   weights?: Record<string, any> | null,
 *   weightsPath?: string,
 *   logger?: import('pino').Logger,
 * }} params
 */
export function routePrompt({
  text,
  embedding = null,
  attachmentCount = 0,
  retrievedChunks = [],
  entities = [],
  policy = buildDefaultPolicy(),
  env = getEnv(),
  weights,
  weightsPath,
  logger = defaultLogger,
}) {
  const reasons = [];
  const routingPolicy = policy.routing || {
    weights: { classifier: 0.6, heuristic: 0.4 },
    thresholds: { small: 0.35, medium: 0.7 },
  };
  const sensitivityThreshold = policy.sensitivity?.threshold ?? 0.7;

  const heuristicRes = computeHeuristicComplexity({
    text,
    attachmentCount,
    retrievedChunkCount: Array.isArray(retrievedChunks) ? retrievedChunks.length : 0,
  });

  const expectedEmbeddingModel =
    env.EMBEDDING_PROVIDER === 'gemini'
      ? env.EMBEDDING_MODEL
      : `mock-embedding-${env.EMBEDDING_DIM}`;

  const clfRes = scoreWithClassifier({
    embedding,
    expectedEmbeddingModel,
    expectedDim: env.EMBEDDING_DIM,
    weights,
    weightsPath,
    logger,
  });

  let blended;
  if (clfRes.used && typeof clfRes.score === 'number') {
    const wClf = routingPolicy.weights.classifier;
    const wHeur = routingPolicy.weights.heuristic;
    const totalW = wClf + wHeur || 1;
    blended = Number(((wClf * clfRes.score + wHeur * heuristicRes.score) / totalW).toFixed(6));
    reasons.push(
      `Blended complexity ${blended.toFixed(3)} (classifier=${clfRes.score.toFixed(3)}, heuristic=${heuristicRes.score.toFixed(3)})`
    );
  } else {
    blended = heuristicRes.score;
    if (clfRes.reason) {
      reasons.push(clfRes.reason);
    }
    reasons.push(`Heuristic-only complexity ${blended.toFixed(3)}`);
  }

  let tier = mapScoreToTier(blended, routingPolicy.thresholds);
  reasons.push(`Complexity tier: ${tier}`);

  const sensitivity = computeSensitivity({
    entities,
    retrievedChunks,
    threshold: sensitivityThreshold,
  });

  if (sensitivity.forced) {
    tier = 'small';
    reasons.push(
      `Sensitivity score ${sensitivity.score.toFixed(3)} >= ${sensitivityThreshold}; forced to small tier`
    );
  }

  const selfHosted = isTierSelfHosted(tier, env);
  if (sensitivity.forced && !selfHosted) {
    reasons.push(
      'WARNING: Sensitivity rule forced small tier, but small tier adapter is NOT self-hosted.'
    );
  }

  return {
    tier,
    taskType: heuristicRes.taskType,
    complexity: {
      heuristic: heuristicRes.score,
      classifier: clfRes.used ? clfRes.score : null,
      blended,
    },
    sensitivity,
    selfHosted,
    classifierUsed: clfRes.used,
    reasons,
  };
}
