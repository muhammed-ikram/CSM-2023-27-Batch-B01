import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { logger as defaultLogger } from '../../config/logger.js';

const DEFAULT_WEIGHTS_PATH = fileURLToPath(
  new URL('../../config/router_weights.json', import.meta.url)
);

let cachedWeightsPath = null;
let cachedWeights = null;

/**
 * Load router_weights.json from disk (returns null if missing or unreadable).
 * @param {string} [weightsPath]
 */
export function loadRouterWeights(weightsPath = DEFAULT_WEIGHTS_PATH) {
  if (cachedWeights && cachedWeightsPath === weightsPath) {
    return cachedWeights;
  }
  if (!existsSync(weightsPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(weightsPath, 'utf8'));
    cachedWeightsPath = weightsPath;
    cachedWeights = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function clearRouterWeightsCache() {
  cachedWeightsPath = null;
  cachedWeights = null;
}

/**
 * Compute numerically stable softmax over logits.
 * @param {number[]} logits
 * @returns {number[]}
 */
function softmax(logits) {
  const maxVal = Math.max(...logits);
  const exps = logits.map((z) => Math.exp(z - maxVal));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / sum);
}

/**
 * Score a query embedding using the exported multinomial LogisticRegression weights.
 * Falls back gracefully (used: false, score: null) on missing weights, missing embedding,
 * or model/dimension mismatch — never crashes.
 *
 * @param {{
 *   embedding?: number[] | null,
 *   expectedEmbeddingModel: string,
 *   expectedDim: number,
 *   weights?: Record<string, any> | null,
 *   weightsPath?: string,
 *   logger?: import('pino').Logger,
 * }} params
 */
export function scoreWithClassifier({
  embedding,
  expectedEmbeddingModel,
  expectedDim,
  weights,
  weightsPath,
  logger = defaultLogger,
}) {
  const resolvedWeights =
    weights !== undefined ? weights : loadRouterWeights(weightsPath || DEFAULT_WEIGHTS_PATH);

  if (!resolvedWeights) {
    logger.warn('router_weights.json not found; falling back to heuristic-only routing');
    return {
      used: false,
      score: null,
      probabilities: null,
      reason: 'Classifier weights missing; using heuristic alone.',
    };
  }

  if (
    resolvedWeights.dim !== expectedDim ||
    resolvedWeights.embeddingModel !== expectedEmbeddingModel
  ) {
    const reason =
      `Classifier weights mismatch (weights: ${resolvedWeights.embeddingModel}/${resolvedWeights.dim}, ` +
      `runtime: ${expectedEmbeddingModel}/${expectedDim}); using heuristic alone.`;
    logger.warn(
      {
        weightsModel: resolvedWeights.embeddingModel,
        weightsDim: resolvedWeights.dim,
        runtimeModel: expectedEmbeddingModel,
        runtimeDim: expectedDim,
      },
      reason
    );
    return { used: false, score: null, probabilities: null, reason };
  }

  if (!Array.isArray(embedding) || embedding.length !== resolvedWeights.dim) {
    const reason = 'Query embedding missing or dimension mismatch; using heuristic alone.';
    logger.warn({ expectedDim: resolvedWeights.dim }, reason);
    return { used: false, score: null, probabilities: null, reason };
  }

  const classes = resolvedWeights.classes || ['small', 'medium', 'large'];
  const logits = classes.map((_, cIdx) => {
    const row = resolvedWeights.coef[cIdx];
    let sum = resolvedWeights.intercept[cIdx];
    for (let j = 0; j < embedding.length; j += 1) {
      sum += row[j] * embedding[j];
    }
    return sum;
  });

  const probs = softmax(logits);
  const probMap = {};
  for (let i = 0; i < classes.length; i += 1) {
    probMap[classes[i]] = probs[i];
  }

  const score = Number(((probMap.medium || 0) * 0.5 + (probMap.large || 0) * 1.0).toFixed(6));

  return {
    used: true,
    score,
    probabilities: probMap,
    reason: null,
  };
}
