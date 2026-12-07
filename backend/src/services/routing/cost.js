import { loadModelsConfig } from '../../adapters/llm/registry.js';

function roundUsd(val) {
  return Number(val.toFixed(8));
}

/**
 * Compute actual cost, always-large baseline cost, and savings (in USD) for a single call,
 * reading per-million-token prices from config/models.json. Small tier always costs 0.
 *
 * @param {{ tier: 'small' | 'medium' | 'large', tokensIn: number, tokensOut: number, modelsConfig?: Record<string, any> }} params
 * @returns {{ actual: number, baseline: number, savings: number }}
 */
export function computeCost({ tier, tokensIn, tokensOut, modelsConfig = loadModelsConfig() }) {
  const tiers = modelsConfig.tiers;
  if (!tiers?.[tier]) {
    throw new Error(`Unknown tier for cost calculation: "${String(tier)}"`);
  }

  const inTok = Math.max(0, Number(tokensIn) || 0);
  const outTok = Math.max(0, Number(tokensOut) || 0);

  const largeCfg = tiers.large;
  const baseline =
    (inTok / 1_000_000) * largeCfg.inputPricePer1M +
    (outTok / 1_000_000) * largeCfg.outputPricePer1M;

  let actual = 0;
  if (tier !== 'small') {
    const tierCfg = tiers[tier];
    actual =
      (inTok / 1_000_000) * tierCfg.inputPricePer1M +
      (outTok / 1_000_000) * tierCfg.outputPricePer1M;
  }

  return {
    actual: roundUsd(actual),
    baseline: roundUsd(baseline),
    savings: roundUsd(baseline - actual),
  };
}

/**
 * Compute total actual cost, baseline cost, and savings across all escalation attempts.
 * Actual cost is the sum of each attempt's cost.
 *
 * @param {Array<{ tier: 'small' | 'medium' | 'large', tokensIn?: number, tokensOut?: number }>} attempts
 * @param {Record<string, any>} [modelsConfig]
 */
export function computeEscalationCost(attempts, modelsConfig = loadModelsConfig()) {
  let actual = 0;
  let baseline = 0;
  for (const attempt of attempts) {
    const c = computeCost({
      tier: attempt.tier,
      tokensIn: attempt.tokensIn || 0,
      tokensOut: attempt.tokensOut || 0,
      modelsConfig,
    });
    actual += c.actual;
    baseline += c.baseline;
  }
  return {
    actual: roundUsd(actual),
    baseline: roundUsd(baseline),
    savings: roundUsd(baseline - actual),
  };
}
