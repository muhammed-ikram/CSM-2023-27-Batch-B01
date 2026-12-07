import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../../config/env.js';
import { createGeminiLlmAdapter } from './gemini.js';
import { createHfSpaceLlmAdapter } from './hfSpace.js';
import { createMockLlmAdapter } from './mock.js';

const VALID_TIERS = Object.freeze(['small', 'medium', 'large']);
const modelsPath = fileURLToPath(new URL('../../config/models.json', import.meta.url));

let cachedModelsConfig;

/**
 * Load config/models.json (cached).
 */
export function loadModelsConfig() {
  if (!cachedModelsConfig) {
    cachedModelsConfig = JSON.parse(readFileSync(modelsPath, 'utf8'));
  }
  return cachedModelsConfig;
}

/**
 * Resolve the model ID for a tier, honoring MODEL_SMALL / MODEL_MEDIUM / MODEL_LARGE overrides.
 * @param {'small' | 'medium' | 'large'} tier
 * @param {ReturnType<typeof getEnv>} [env]
 * @returns {string}
 */
export function resolveTierModel(tier, env = getEnv()) {
  if (!VALID_TIERS.includes(tier)) {
    throw new Error(`Invalid tier "${String(tier)}". Expected small, medium, or large.`);
  }
  const envKey = `MODEL_${tier.toUpperCase()}`;
  const override = env[envKey];
  if (typeof override === 'string' && override.trim()) {
    return override.trim();
  }
  const cfg = loadModelsConfig();
  return cfg.tiers[tier].id;
}

/**
 * Resolve the effective small-tier provider in live mode.
 * Defaults to 'hfspace' when both HF_SPACE_URL and HF_SPACE_TOKEN are set, otherwise 'mock'.
 * @param {ReturnType<typeof getEnv>} [env]
 * @returns {'hfspace' | 'gemini' | 'mock'}
 */
export function resolveSmallTierProvider(env = getEnv()) {
  if (env.SMALL_TIER_PROVIDER) {
    return env.SMALL_TIER_PROVIDER;
  }
  if (env.HF_SPACE_URL?.trim() && env.HF_SPACE_TOKEN?.trim()) {
    return 'hfspace';
  }
  return 'mock';
}

/**
 * Return the configured LLM adapter for `tier` (`small` | `medium` | `large`).
 * Fails fast with a clear message if live configuration is incomplete.
 * @param {'small' | 'medium' | 'large'} tier
 * @param {{ env?: ReturnType<typeof getEnv>, logger?: import('pino').Logger }} [options]
 * @returns {import('./interface.js').LlmAdapter}
 */
export function getAdapter(tier, options = {}) {
  if (!VALID_TIERS.includes(tier)) {
    throw new Error(`Invalid tier "${String(tier)}". Expected small, medium, or large.`);
  }

  const env = options.env || getEnv();
  if (env.LLM_MODE === 'mock') {
    return createMockLlmAdapter(tier);
  }

  const model = resolveTierModel(tier, env);

  if (tier === 'medium' || tier === 'large') {
    if (!env.GEMINI_API_KEY?.trim()) {
      throw new Error(
        `Live mode requires GEMINI_API_KEY for the "${tier}" tier. Set GEMINI_API_KEY or switch LLM_MODE=mock.`
      );
    }
    return createGeminiLlmAdapter({
      tier,
      model,
      apiKey: env.GEMINI_API_KEY,
      timeoutMs: env.ADAPTER_TIMEOUT_MS,
      maxRetries: env.ADAPTER_MAX_RETRIES,
      logger: options.logger,
    });
  }

  // Small tier in live mode
  const smallProvider = resolveSmallTierProvider(env);
  if (smallProvider === 'mock') {
    return createMockLlmAdapter('small');
  }
  if (smallProvider === 'gemini') {
    if (!env.GEMINI_API_KEY?.trim()) {
      throw new Error(
        'SMALL_TIER_PROVIDER=gemini requires GEMINI_API_KEY in live mode.'
      );
    }
    return createGeminiLlmAdapter({
      tier: 'small',
      model,
      apiKey: env.GEMINI_API_KEY,
      timeoutMs: env.ADAPTER_TIMEOUT_MS,
      maxRetries: env.ADAPTER_MAX_RETRIES,
      logger: options.logger,
    });
  }
  if (smallProvider === 'hfspace') {
    if (!env.HF_SPACE_URL?.trim() || !env.HF_SPACE_TOKEN?.trim()) {
      throw new Error(
        'SMALL_TIER_PROVIDER=hfspace requires both HF_SPACE_URL and HF_SPACE_TOKEN in live mode.'
      );
    }
    return createHfSpaceLlmAdapter({
      tier: 'small',
      model,
      url: env.HF_SPACE_URL,
      token: env.HF_SPACE_TOKEN,
      timeoutMs: env.HF_SPACE_TIMEOUT_MS,
      logger: options.logger,
    });
  }

  throw new Error(`Unsupported SMALL_TIER_PROVIDER: "${String(smallProvider)}".`);
}
