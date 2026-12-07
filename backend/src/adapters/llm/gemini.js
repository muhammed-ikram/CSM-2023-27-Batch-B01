import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { logger as defaultLogger } from '../../config/logger.js';
import {
  AdapterAuthError,
  AdapterError,
  AdapterRateLimitError,
  AdapterTimeoutError,
} from './errors.js';
import { estimateTokens } from './mock.js';

const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 250;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Choose minimal ThinkingConfig based on the installed @google/genai SDK types:
 * - Gemini 2.5 models use `thinkingConfig: { thinkingBudget: 0 }` (disabled)
 * - Gemini 3.x flash-lite models use `thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }`
 * - Other Gemini 3.x models (e.g. gemini-3.7-flash) use `thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }`
 *   (MINIMAL is rejected with HTTP 400 on non-lite Gemini 3.x models)
 * @param {string} model
 * @returns {import('@google/genai').ThinkingConfig | undefined}
 */
export function buildMinimalThinkingConfig(model) {
  if (/^gemini-2\.5/i.test(model)) {
    return { thinkingBudget: 0 };
  }
  if (/^gemini-3.*lite/i.test(model)) {
    return { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  if (/^gemini-3/i.test(model)) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  return undefined;
}

function getHttpStatus(err) {
  if (!err || typeof err !== 'object') return null;
  const candidate = err.status ?? err.statusCode ?? err.code;
  if (typeof candidate === 'number' && Number.isInteger(candidate)) {
    return candidate;
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isTimeoutErr(err) {
  return (
    err instanceof AdapterTimeoutError ||
    err?.name === 'TimeoutError' ||
    err?.name === 'AbortError' ||
    /timeout|timed out|aborted/i.test(String(err?.message || ''))
  );
}

function isRetryableStatus(status, err) {
  if (status === 429 || (status !== null && status >= 500 && status < 600)) {
    return true;
  }
  return /RESOURCE_EXHAUSTED|UNAVAILABLE|INTERNAL/i.test(String(err?.message || ''));
}

function mapGeminiError(err, { tier, attempts }) {
  if (err instanceof AdapterError) return err;
  const status = getHttpStatus(err);
  if (isTimeoutErr(err)) {
    return new AdapterTimeoutError(
      `Gemini ${tier} request timed out after ${attempts} attempt(s).`,
      { provider: 'gemini', tier }
    );
  }
  if (status === 401 || status === 403) {
    return new AdapterAuthError(`Gemini ${tier} authentication failed (HTTP ${status}).`, {
      provider: 'gemini',
      tier,
    });
  }
  if (status === 429) {
    return new AdapterRateLimitError(
      `Gemini ${tier} rate limit exceeded after ${attempts} attempt(s) (HTTP 429).`,
      { provider: 'gemini', tier }
    );
  }
  const statusPart = status !== null ? ` (HTTP ${status})` : '';
  return new AdapterError(
    `Gemini ${tier} request failed after ${attempts} attempt(s)${statusPart}.`,
    {
      provider: 'gemini',
      tier,
      statusCode: status && status >= 400 && status < 600 ? status : 502,
    }
  );
}

/**
 * Create a Gemini LLM adapter backed by @google/genai.
 * @param {{
 *   tier: 'small' | 'medium' | 'large',
 *   model: string,
 *   apiKey?: string,
 *   timeoutMs?: number,
 *   maxRetries?: number,
 *   baseDelayMs?: number,
 *   client?: { models: { generateContent: Function } },
 *   sleep?: (ms: number) => Promise<void>,
 *   logger?: import('pino').Logger,
 * }} options
 * @returns {import('./interface.js').LlmAdapter}
 */
export function createGeminiLlmAdapter(options) {
  const {
    tier,
    model,
    apiKey,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    sleep = defaultSleep,
    logger = defaultLogger,
  } = options;

  if (!model || !String(model).trim()) {
    throw new Error(`Gemini adapter for tier "${tier}" requires a model ID.`);
  }
  if (!options.client && (!apiKey || !String(apiKey).trim())) {
    throw new Error(`GEMINI_API_KEY is required for live Gemini "${tier}" tier.`);
  }

  const ai = options.client || new GoogleGenAI({ apiKey });

  return {
    id: `gemini:${model}`,
    tier,
    provider: 'gemini',
    model,
    selfHosted: false,
    async generate({ messages = [], maxTokens = 1024, temperature }) {
      const start = performance.now();

      const systemParts = [];
      const contents = [];
      let totalInputChars = 0;

      for (const msg of messages) {
        const content = String(msg?.content || '');
        totalInputChars += content.length;
        if (msg?.role === 'system') {
          if (content.trim()) systemParts.push(content);
        } else {
          contents.push({
            role: msg?.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: content }],
          });
        }
      }

      if (contents.length === 0) {
        contents.push({ role: 'user', parts: [{ text: '' }] });
      }

      const thinkingConfig = buildMinimalThinkingConfig(model);
      const maxAttempts = Math.max(1, maxRetries + 1);

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('Adapter timeout')), timeoutMs);

        try {
          const config = {
            maxOutputTokens: maxTokens,
            abortSignal: controller.signal,
          };
          if (systemParts.length > 0) {
            config.systemInstruction = systemParts.join('\n\n');
          }
          if (typeof temperature === 'number') {
            config.temperature = temperature;
          }
          if (thinkingConfig) {
            config.thinkingConfig = thinkingConfig;
          }

          const response = await ai.models.generateContent({
            model,
            contents,
            config,
          });
          clearTimeout(timer);

          const text = typeof response?.text === 'string' ? response.text : '';
          const usage = response?.usageMetadata;

          let tokensIn;
          let tokensOut;
          if (usage && typeof usage.promptTokenCount === 'number') {
            tokensIn = usage.promptTokenCount;
          } else {
            tokensIn = Math.max(1, estimateTokens('x'.repeat(totalInputChars)));
            logger.warn(
              { tier, model, provider: 'gemini' },
              'Gemini response missing promptTokenCount; fell back to character estimate'
            );
          }

          if (usage && typeof usage.candidatesTokenCount === 'number') {
            const thoughts =
              typeof usage.thoughtsTokenCount === 'number' ? usage.thoughtsTokenCount : 0;
            tokensOut = usage.candidatesTokenCount + thoughts;
          } else {
            tokensOut = text.length === 0 ? 0 : Math.max(1, estimateTokens(text));
            logger.warn(
              { tier, model, provider: 'gemini' },
              'Gemini response missing candidatesTokenCount; fell back to character estimate'
            );
          }

          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          logger.info(
            { tier, model, provider: 'gemini', tokensIn, tokensOut, latencyMs, status: 'ok' },
            'LLM generation completed'
          );

          return {
            text,
            tokensIn,
            tokensOut,
            latencyMs,
            model,
            provider: 'gemini',
          };
        } catch (err) {
          clearTimeout(timer);
          const status = getHttpStatus(err);
          if (!isTimeoutErr(err) && isRetryableStatus(status, err) && attempt < maxAttempts) {
            const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
            await sleep(delayMs);
            continue;
          }
          const mapped = mapGeminiError(err, { tier, attempts: attempt });
          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          logger.warn(
            {
              tier,
              model,
              provider: 'gemini',
              latencyMs,
              status: 'error',
              errorCode: mapped.code,
            },
            'LLM generation failed'
          );
          throw mapped;
        }
      }

      throw new AdapterError(`Gemini ${tier} request failed.`, { provider: 'gemini', tier });
    },
  };
}
