import { GoogleGenAI } from '@google/genai';
import { l2Normalize } from './mock.js';

const DEFAULT_MODEL = 'gemini-embedding-001';
const DEFAULT_DIM = 768;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_BASE_DELAY_MS = 250;

/**
 * Extract an HTTP status code from a Gemini SDK error when available.
 * @param {unknown} err
 * @returns {number | null}
 */
function getErrorStatus(err) {
  if (!err || typeof err !== 'object') return null;
  const candidate = err.status ?? err.statusCode ?? err.code;
  if (typeof candidate === 'number' && Number.isInteger(candidate)) {
    return candidate;
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  const match = msg.match(/\b(429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Determine whether a Gemini embedding error is retryable (429 or 5xx).
 * @param {unknown} err
 * @returns {boolean}
 */
function isRetryableError(err) {
  const status = getErrorStatus(err);
  if (status === 429 || (status !== null && status >= 500 && status < 600)) {
    return true;
  }
  const msg = typeof err?.message === 'string' ? err.message : '';
  return /RESOURCE_EXHAUSTED|UNAVAILABLE|INTERNAL/i.test(msg);
}

/**
 * Default async sleep helper.
 * @param {number} ms
 */
function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a Gemini embedding provider backed by @google/genai.
 *
 * NOTE: Document chunks are embedded raw (unmasked) by design for this prototype
 * (synthetic data only). A production deployment would use a self-hosted embedding model.
 *
 * @param {{
 *   apiKey?: string,
 *   model?: string,
 *   dim?: number,
 *   batchSize?: number,
 *   maxRetries?: number,
 *   baseDelayMs?: number,
 *   client?: { models: { embedContent: Function } },
 *   sleep?: (ms: number) => Promise<void>,
 * }} [options]
 * @returns {import('./interface.js').EmbeddingProvider}
 */
export function createGeminiEmbeddingProvider(options = {}) {
  const model = options.model || DEFAULT_MODEL;
  const dim = options.dim || DEFAULT_DIM;
  const batchSize = options.batchSize || DEFAULT_BATCH_SIZE;
  const maxRetries = options.maxRetries || DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const sleep = options.sleep || defaultSleep;

  if (!options.client && (!options.apiKey || !String(options.apiKey).trim())) {
    throw new Error('GEMINI_API_KEY is required when EMBEDDING_PROVIDER is set to "gemini".');
  }

  const ai = options.client || new GoogleGenAI({ apiKey: options.apiKey });

  async function embedBatch(batch, taskType) {
    let lastStatus = null;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const response = await ai.models.embedContent({
          model,
          contents: batch,
          config: {
            outputDimensionality: dim,
            taskType,
          },
        });

        const embeddings = response?.embeddings;
        if (!Array.isArray(embeddings) || embeddings.length !== batch.length) {
          throw new Error(
            `Gemini embedding response count mismatch (expected ${batch.length}, got ${
              Array.isArray(embeddings) ? embeddings.length : 0
            }).`
          );
        }

        return embeddings.map((entry) => {
          const values = entry?.values;
          if (!Array.isArray(values) || values.length !== dim) {
            throw new Error(
              `Gemini embedding dimension mismatch (expected ${dim}, got ${
                Array.isArray(values) ? values.length : 0
              }).`
            );
          }
          return l2Normalize(values);
        });
      } catch (err) {
        lastStatus = getErrorStatus(err);
        if (isRetryableError(err) && attempt < maxRetries) {
          const delayMs = baseDelayMs * Math.pow(2, attempt - 1);
          await sleep(delayMs);
          continue;
        }
        // Never include input text or API keys in thrown error messages.
        const statusPart = lastStatus !== null ? ` (HTTP ${lastStatus})` : '';
        const wrapped = new Error(
          `Gemini embedding request failed after ${attempt} attempt(s)${statusPart}.`
        );
        wrapped.code = 'EMBEDDING_PROVIDER_ERROR';
        wrapped.statusCode = lastStatus === 429 ? 503 : 502;
        throw wrapped;
      }
    }

    const wrapped = new Error(`Gemini embedding request failed after ${maxRetries} attempt(s).`);
    wrapped.code = 'EMBEDDING_PROVIDER_ERROR';
    wrapped.statusCode = 502;
    throw wrapped;
  }

  return {
    id: `gemini:${model}`,
    dim,
    async embed(texts, embedOptions = { kind: 'query' }) {
      if (!Array.isArray(texts) || texts.length === 0) {
        return [];
      }
      const kind = embedOptions?.kind === 'document' ? 'document' : 'query';
      const taskType = kind === 'document' ? 'RETRIEVAL_DOCUMENT' : 'RETRIEVAL_QUERY';

      const allVectors = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize).map((t) => String(t ?? ''));
        const batchVectors = await embedBatch(batch, taskType);
        allVectors.push(...batchVectors);
      }
      return allVectors;
    },
  };
}
