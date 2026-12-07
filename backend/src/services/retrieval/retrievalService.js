import { getEnv } from '../../config/env.js';
import { createEmbeddingProvider } from '../../adapters/embedding/index.js';
import { getActivePolicy as defaultGetActivePolicy } from '../policy/index.js';
import { buildQdrantFilter, getRetrievalScope } from '../policy/policyService.js';
import { searchChunks as defaultSearchChunks } from '../qdrant.js';

/**
 * Create a role-filtered retrieval service.
 *
 * SECURITY INVARIANT: The Qdrant access-control filter is mandatory and derived
 * exclusively from the authenticated `user` object ({ role, department }) and the
 * active policy via `getRetrievalScope` + `buildQdrantFilter`. There is intentionally
 * no flag, option, or override to bypass or weaken this filter, and unknown roles
 * throw `UnknownRoleError` (fail-closed) so unauthorized chunks can never be retrieved.
 *
 * @param {{
 *   env?: ReturnType<typeof getEnv>,
 *   embeddingProvider?: import('../../adapters/embedding/interface.js').EmbeddingProvider,
 *   qdrant?: import('@qdrant/js-client-rest').QdrantClient,
 *   collection?: string,
 *   getActivePolicy?: typeof defaultGetActivePolicy,
 *   policy?: Record<string, any>,
 *   searchChunks?: typeof defaultSearchChunks,
 * }} [deps]
 */
export function createRetrievalService(deps = {}) {
  const getConfig = () => deps.env || getEnv();
  const getProvider = () => deps.embeddingProvider || createEmbeddingProvider(getConfig());
  const getPolicy = async () => deps.policy || (deps.getActivePolicy || defaultGetActivePolicy)();
  const search = deps.searchChunks || defaultSearchChunks;

  /**
   * Retrieve top-K chunks matching `query` strictly within `user`'s role and department scope.
   * @param {{
   *   query: string,
   *   user: { role: string, department: string },
   *   topK?: number,
   *   minScore?: number,
   * }} params
   * @returns {Promise<{ chunks: Array<{ docId: string, title: string, page: number, heading: string | null, text: string, department: string, classification_level: number, score: number }> }>}
   */
  async function retrieveChunks({ query, user, topK = 5, minScore = 0.0 }) {
    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('Retrieval query must be a non-empty string.');
    }
    if (!user || typeof user !== 'object') {
      throw new Error('Authenticated user object is required for retrieval.');
    }

    // Build mandatory filter strictly from the authenticated user and active policy.
    // Throws UnknownRoleError on any unrecognized role (fail-closed).
    const activePolicy = await getPolicy();
    const scope = getRetrievalScope({ role: user.role, department: user.department }, activePolicy);
    const filter = buildQdrantFilter(scope);

    const provider = getProvider();
    const [vector] = await provider.embed([query], { kind: 'query' });

    const chunks = await search({
      qdrant: deps.qdrant,
      collection: deps.collection || getConfig().QDRANT_COLLECTION,
      vector,
      filter,
      topK,
      minScore,
    });

    return { chunks };
  }

  return { retrieveChunks };
}

const defaultRetrievalService = createRetrievalService();

export const retrieveChunks = defaultRetrievalService.retrieveChunks;
