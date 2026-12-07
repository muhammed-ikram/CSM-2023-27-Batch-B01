import { logger as defaultLogger } from '../../config/logger.js';
import {
  AdapterAuthError,
  AdapterError,
  AdapterRateLimitError,
  AdapterTimeoutError,
} from './errors.js';
import { estimateTokens } from './mock.js';

const DEFAULT_TIMEOUT_MS = 120000;
const COLD_START_DELAY_MS = 1500;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create an OpenAI-compatible Hugging Face Space LLM adapter (self-hosted llama-server).
 * Retries once on HTTP 503 (Space cold start). Never logs the bearer token or prompt text.
 * @param {{
 *   tier?: 'small' | 'medium' | 'large',
 *   model?: string,
 *   url: string,
 *   token: string,
 *   timeoutMs?: number,
 *   coldStartDelayMs?: number,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 *   logger?: import('pino').Logger,
 * }} options
 * @returns {import('./interface.js').LlmAdapter}
 */
export function createHfSpaceLlmAdapter(options) {
  const {
    tier = 'small',
    model = 'self-hosted/small-instruct',
    url,
    token,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    coldStartDelayMs = COLD_START_DELAY_MS,
    fetchImpl = fetch,
    sleep = defaultSleep,
    logger = defaultLogger,
  } = options;

  if (!url || !String(url).trim()) {
    throw new Error('HF_SPACE_URL is required for the hfspace adapter.');
  }
  if (!token || !String(token).trim()) {
    throw new Error('HF_SPACE_TOKEN is required for the hfspace adapter.');
  }

  const endpoint = `${String(url).replace(/\/+$/, '')}/v1/chat/completions`;

  return {
    id: `hfspace:${model}`,
    tier,
    provider: 'hfspace',
    model,
    selfHosted: true,
    async generate({ messages = [], maxTokens = 512, temperature }) {
      const start = performance.now();
      const inputText = messages.map((m) => String(m?.content || '')).join('\n');

      const body = {
        model,
        messages: messages.map((m) => ({
          role: m.role,
          content: String(m.content || ''),
        })),
        max_tokens: maxTokens,
      };
      if (typeof temperature === 'number') {
        body.temperature = temperature;
      }

      // Allow 1 retry on HTTP 503 (cold start) -> up to 2 attempts
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        let res;
        try {
          res = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
          const mapped = isTimeout
            ? new AdapterTimeoutError(`HF Space ${tier} request timed out.`, {
                provider: 'hfspace',
                tier,
              })
            : new AdapterError(`HF Space ${tier} service unreachable.`, {
                provider: 'hfspace',
                tier,
                statusCode: 502,
              });
          logger.warn(
            { tier, model, provider: 'hfspace', latencyMs, status: 'error', errorCode: mapped.code },
            'LLM generation failed'
          );
          throw mapped;
        }

        if (res.status === 503 && attempt === 1) {
          await sleep(coldStartDelayMs);
          continue;
        }

        if (!res.ok) {
          const latencyMs = Math.max(1, Math.round(performance.now() - start));
          let mapped;
          if (res.status === 401 || res.status === 403) {
            mapped = new AdapterAuthError(
              `HF Space ${tier} authentication failed (HTTP ${res.status}).`,
              { provider: 'hfspace', tier }
            );
          } else if (res.status === 429) {
            mapped = new AdapterRateLimitError(`HF Space ${tier} rate limited (HTTP 429).`, {
              provider: 'hfspace',
              tier,
            });
          } else {
            mapped = new AdapterError(`HF Space ${tier} returned HTTP ${res.status}.`, {
              provider: 'hfspace',
              tier,
              statusCode: res.status >= 400 && res.status < 600 ? res.status : 502,
            });
          }
          logger.warn(
            { tier, model, provider: 'hfspace', latencyMs, status: 'error', errorCode: mapped.code },
            'LLM generation failed'
          );
          throw mapped;
        }

        const data = await res.json();
        const text = String(data?.choices?.[0]?.message?.content ?? '');
        const usage = data?.usage;
        const tokensIn =
          typeof usage?.prompt_tokens === 'number'
            ? usage.prompt_tokens
            : Math.max(1, estimateTokens(inputText));
        const tokensOut =
          typeof usage?.completion_tokens === 'number'
            ? usage.completion_tokens
            : text.length === 0
              ? 0
              : Math.max(1, estimateTokens(text));
        const resolvedModel = typeof data?.model === 'string' && data.model ? data.model : model;
        const latencyMs = Math.max(1, Math.round(performance.now() - start));

        logger.info(
          {
            tier,
            model: resolvedModel,
            provider: 'hfspace',
            tokensIn,
            tokensOut,
            latencyMs,
            status: 'ok',
          },
          'LLM generation completed'
        );

        return {
          text,
          tokensIn,
          tokensOut,
          latencyMs,
          model: resolvedModel,
          provider: 'hfspace',
        };
      }

      throw new AdapterError(`HF Space ${tier} request failed.`, { provider: 'hfspace', tier });
    },
  };
}
