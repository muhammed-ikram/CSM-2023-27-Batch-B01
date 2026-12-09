import { getEnv } from '../../config/env.js';
import { createEmbeddingProvider } from '../../adapters/embedding/index.js';
import { getActivePolicy as defaultGetActivePolicy } from '../policy/index.js';
import { buildQdrantFilter, getRetrievalScope } from '../policy/policyService.js';
import {
  searchChunks as defaultSearchChunks,
  searchChunksMetadataOnly as defaultSearchChunksMetadataOnly,
} from '../qdrant.js';

const LEVEL_NAMES = {
  0: 'Public',
  1: 'Internal',
  2: 'Confidential',
};

/**
 * Compute a clear human-readable reason why a chunk was blocked for a given retrieval scope.
 * Pure function.
 * @param {{
 *   chunk: { department?: string, classification_level?: number },
 *   scope: { maxClassification: number, departments: string[] | null },
 *   policy?: Record<string, any>,
 * }} params
 * @returns {string}
 */
export function computeBlockReason({ chunk, scope, policy }) {
  const reasons = [];
  const levelMap = new Map(Object.entries(LEVEL_NAMES).map(([k, v]) => [Number(k), v]));
  if (Array.isArray(policy?.classificationLevels)) {
    for (const c of policy.classificationLevels) {
      if (typeof c?.level === 'number' && typeof c?.name === 'string') {
        levelMap.set(c.level, c.name);
      }
    }
  }

  const chunkLevel = chunk.classification_level;
  if (typeof chunkLevel === 'number' && chunkLevel > scope.maxClassification) {
    const chunkLevelName = levelMap.get(chunkLevel) ?? `Level ${chunkLevel}`;
    const maxLevelName = levelMap.get(scope.maxClassification) ?? `Level ${scope.maxClassification}`;
    reasons.push(`classification above clearance (${chunkLevelName} > ${maxLevelName})`);
  }

  if (
    scope.departments !== null &&
    typeof chunk.department === 'string' &&
    !scope.departments.includes(chunk.department)
  ) {
    reasons.push(`department outside scope (${chunk.department})`);
  }

  return reasons.length > 0 ? reasons.join('; ') : 'blocked by access policy';
}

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
 *   searchChunksMetadataOnly?: typeof defaultSearchChunksMetadataOnly,
 * }} [deps]
 */
export function createRetrievalService(deps = {}) {
  const getConfig = () => deps.env || getEnv();
  const getProvider = () => deps.embeddingProvider || createEmbeddingProvider(getConfig());
  const getPolicy = async () => deps.policy || (deps.getActivePolicy || defaultGetActivePolicy)();
  const search = deps.searchChunks || defaultSearchChunks;
  const searchMetadataOnly = deps.searchChunksMetadataOnly || defaultSearchChunksMetadataOnly;

  /**
   * Retrieve top-K chunks matching `query` (or a precomputed `queryVector`) strictly within `user`'s
   * role and department scope. The filter is always mandatory.
   * @param {{
   *   query?: string,
   *   queryVector?: number[],
   *   user: { role: string, department: string },
   *   topK?: number,
   *   minScore?: number,
   * }} params
   * @returns {Promise<{ chunks: Array<{ docId: string, title: string, page: number, heading: string | null, text: string, department: string, classification_level: number, score: number }> }>}
   */
  async function retrieveChunks({ query, queryVector, user, topK = 5, minScore = 0.0 }) {
    if (!user || typeof user !== 'object') {
      throw new Error('Authenticated user object is required for retrieval.');
    }

    const hasVector = Array.isArray(queryVector) && queryVector.length > 0;
    if (!hasVector && (typeof query !== 'string' || !query.trim())) {
      throw new Error('Retrieval query must be a non-empty string.');
    }

    // Build mandatory filter strictly from the authenticated user and active policy.
    // Throws UnknownRoleError on any unrecognized role (fail-closed).
    const activePolicy = await getPolicy();
    const scope = getRetrievalScope({ role: user.role, department: user.department }, activePolicy);
    const filter = buildQdrantFilter(scope);

    let vector = queryVector;
    if (!hasVector) {
      const provider = getProvider();
      [vector] = await provider.embed([query], { kind: 'query' });
    }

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

  /**
   * Shadow retrieval: unfiltered metadata-only search that returns ONLY hits the filtered search
   * did not return, with no `text` field (excluded at the Qdrant query layer).
   *
   * NOTE: This function exists ONLY for the admin Inspector and compare view so admins can see
   * which documents were blocked by the role/department filter. It must NEVER be exposed to
   * non-admin users or passed to the LLM.
   *
   * @param {{
   *   queryVector: number[],
   *   user: { role: string, department: string },
   *   topK?: number,
   *   minScore?: number,
   *   allowedChunks?: Array<{ docId?: string, page?: number }>,
   * }} params
   * @returns {Promise<Array<{ docId: string, title: string, department: string, classification_level: number, score: number, reason: string }>>}
   */
  async function shadowRetrieve({ queryVector, user, topK = 5, minScore = 0.0, allowedChunks = [] }) {
    if (!Array.isArray(queryVector) || queryVector.length === 0) {
      throw new Error('shadowRetrieve requires a non-empty queryVector.');
    }
    if (!user || typeof user !== 'object') {
      throw new Error('Authenticated user object is required for shadow retrieval.');
    }

    const activePolicy = await getPolicy();
    const scope = getRetrievalScope({ role: user.role, department: user.department }, activePolicy);

    const hits = await searchMetadataOnly({
      qdrant: deps.qdrant,
      collection: deps.collection || getConfig().QDRANT_COLLECTION,
      vector: queryVector,
      topK,
      minScore,
    });

    const allowedKeys = new Set(
      (allowedChunks || []).map((c) => `${c.docId ?? ''}:${c.page ?? ''}`)
    );

    const blocked = [];
    for (const hit of hits) {
      const key = `${hit.docId ?? ''}:${hit.page ?? ''}`;
      if (allowedKeys.has(key)) continue;

      const exceedsClearance =
        typeof hit.classification_level === 'number' &&
        hit.classification_level > scope.maxClassification;
      const outsideDepartment =
        scope.departments !== null &&
        typeof hit.department === 'string' &&
        !scope.departments.includes(hit.department);

      if (!exceedsClearance && !outsideDepartment) continue;

      blocked.push({
        docId: hit.docId,
        title: hit.title,
        department: hit.department,
        classification_level: hit.classification_level,
        score: hit.score,
        reason: computeBlockReason({ chunk: hit, scope, policy: activePolicy }),
      });
    }

    return blocked;
  }

  return { retrieveChunks, shadowRetrieve };
}

const defaultRetrievalService = createRetrievalService();

export const retrieveChunks = defaultRetrievalService.retrieveChunks;
export const shadowRetrieve = defaultRetrievalService.shadowRetrieve;
