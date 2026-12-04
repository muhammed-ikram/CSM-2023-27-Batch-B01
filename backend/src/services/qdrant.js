import { QdrantClient } from '@qdrant/js-client-rest';
import { getEnv } from '../config/env.js';

let client;

/**
 * Get a singleton Qdrant REST client configured from environment variables.
 * @returns {QdrantClient | null}
 */
export function getQdrantClient() {
  const env = getEnv();
  if (!env.QDRANT_URL) {
    return null;
  }
  if (!client) {
    client = new QdrantClient({
      url: env.QDRANT_URL,
      apiKey: env.QDRANT_API_KEY || undefined,
    });
  }
  return client;
}

/**
 * Check Qdrant connectivity for the readiness endpoint.
 * @returns {Promise<{ status: 'ok' | 'down' | 'unconfigured', latencyMs: number, error?: string }>}
 */
export async function checkQdrantHealth() {
  const qdrant = getQdrantClient();
  if (!qdrant) {
    return { status: 'unconfigured', latencyMs: 0, error: 'QDRANT_URL is not configured' };
  }

  const start = performance.now();
  try {
    await qdrant.getCollections();
    return { status: 'ok', latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      error: err instanceof Error ? err.message : 'Qdrant health check failed',
    };
  }
}
