import { getEnv } from '../../config/env.js';
import { createMockEmbeddingProvider } from './mock.js';
import { createGeminiEmbeddingProvider } from './gemini.js';

/**
 * Instantiate the configured embedding provider based on EMBEDDING_PROVIDER.
 * @param {ReturnType<typeof getEnv>} [env]
 * @returns {import('./interface.js').EmbeddingProvider}
 */
export function createEmbeddingProvider(env = getEnv()) {
  if (env.EMBEDDING_PROVIDER === 'gemini') {
    return createGeminiEmbeddingProvider({
      apiKey: env.GEMINI_API_KEY,
      model: env.EMBEDDING_MODEL,
      dim: env.EMBEDDING_DIM,
      batchSize: env.EMBED_BATCH_SIZE,
    });
  }
  return createMockEmbeddingProvider({ dim: env.EMBEDDING_DIM });
}

export { createMockEmbeddingProvider, createGeminiEmbeddingProvider };
