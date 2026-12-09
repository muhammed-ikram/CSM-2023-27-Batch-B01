import { createHash } from 'node:crypto';
import { QdrantClient } from '@qdrant/js-client-rest';
import { getEnv } from '../config/env.js';

const UPSERT_BATCH_SIZE = 64;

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

/**
 * Derive a deterministic RFC 4122 UUID from sha1(docId + ':' + chunkIndex).
 * @param {string} docId
 * @param {number} chunkIndex
 * @returns {string}
 */
export function deterministicPointId(docId, chunkIndex) {
  const hash = createHash('sha1').update(`${docId}:${chunkIndex}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  // Set version 5 (0101) and RFC 4122 variant (10xx)
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Require a Qdrant client instance or throw a clear 503 error.
 * @param {QdrantClient | null | undefined} qdrant
 */
function requireClient(qdrant) {
  const resolved = qdrant || getQdrantClient();
  if (!resolved) {
    const err = new Error('Qdrant is not configured (QDRANT_URL is missing).');
    err.code = 'QDRANT_UNCONFIGURED';
    err.statusCode = 503;
    throw err;
  }
  return resolved;
}

/**
 * Ensure a Qdrant collection exists with Cosine distance and exact vector dimension `dim`.
 * Fails loudly if the collection already exists with a different vector size.
 * @param {{ qdrant?: QdrantClient, collection?: string, dim?: number }} [options]
 */
export async function ensureCollection(options = {}) {
  const env = getEnv();
  const qdrant = requireClient(options.qdrant);
  const collection = options.collection || env.QDRANT_COLLECTION;
  const dim = options.dim ?? env.EMBEDDING_DIM;

  let existing = null;
  try {
    existing = await qdrant.getCollection(collection);
  } catch (err) {
    const status = err?.status ?? err?.statusCode ?? err?.data?.status;
    if (status !== 404 && !/not found|doesn't exist/i.test(String(err?.message || ''))) {
      throw err;
    }
  }

  if (existing) {
    const vectorsCfg = existing?.config?.params?.vectors;
    const existingSize =
      typeof vectorsCfg?.size === 'number' ? vectorsCfg.size : vectorsCfg?.default?.size;
    if (existingSize !== dim) {
      const err = new Error(
        `Qdrant collection "${collection}" exists with vector dimension ${existingSize}, expected ${dim}.`
      );
      err.code = 'QDRANT_DIMENSION_MISMATCH';
      err.statusCode = 500;
      throw err;
    }
    return { collection, created: false, dim };
  }

  await qdrant.createCollection(collection, {
    vectors: {
      size: dim,
      distance: 'Cosine',
    },
  });
  return { collection, created: true, dim };
}

/**
 * Ensure payload indexes exist for classification_level (integer), department (keyword), and docId (keyword).
 * @param {{ qdrant?: QdrantClient, collection?: string }} [options]
 */
export async function ensurePayloadIndexes(options = {}) {
  const env = getEnv();
  const qdrant = requireClient(options.qdrant);
  const collection = options.collection || env.QDRANT_COLLECTION;

  const indexes = [
    { field_name: 'classification_level', field_schema: 'integer' },
    { field_name: 'department', field_schema: 'keyword' },
    { field_name: 'docId', field_schema: 'keyword' },
  ];

  for (const idx of indexes) {
    await qdrant.createPayloadIndex(collection, {
      field_name: idx.field_name,
      field_schema: idx.field_schema,
      wait: true,
    });
  }
  return { collection, indexes: indexes.map((i) => i.field_name) };
}

/**
 * Upsert document chunks and their vectors in batches of up to 64 points.
 * Payload fields are strictly: docId, title, chunkIndex, page, heading, text, department, classification_level.
 * @param {{
 *   qdrant?: QdrantClient,
 *   collection?: string,
 *   docId: string,
 *   title: string,
 *   department: string,
 *   classification_level: number,
 *   chunks: Array<{ index: number, text: string, page: number, heading?: string | null }>,
 *   vectors: number[][],
 * }} params
 */
export async function upsertChunks(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  const { docId, title, department, classification_level, chunks, vectors } = params;

  if (chunks.length !== vectors.length) {
    throw new Error(`Chunk count (${chunks.length}) does not match vector count (${vectors.length}).`);
  }

  const points = chunks.map((chunk, i) => ({
    id: deterministicPointId(docId, chunk.index),
    vector: vectors[i],
    payload: {
      docId,
      title,
      chunkIndex: chunk.index,
      page: chunk.page,
      heading: chunk.heading ?? null,
      text: chunk.text,
      department,
      classification_level,
    },
  }));

  for (let i = 0; i < points.length; i += UPSERT_BATCH_SIZE) {
    const batch = points.slice(i, i + UPSERT_BATCH_SIZE);
    await qdrant.upsert(collection, {
      wait: true,
      points: batch,
    });
  }

  return { upserted: points.length };
}

/**
 * Delete all Qdrant points belonging to a document.
 * @param {{ qdrant?: QdrantClient, collection?: string, docId: string }} params
 */
export async function deleteByDocId(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  await qdrant.delete(collection, {
    wait: true,
    filter: {
      must: [{ key: 'docId', match: { value: params.docId } }],
    },
  });
}

/**
 * Update payload fields on all points belonging to a document (no re-embedding).
 * @param {{ qdrant?: QdrantClient, collection?: string, docId: string, payload: Record<string, unknown> }} params
 */
export async function setPayloadByDocId(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  await qdrant.setPayload(collection, {
    wait: true,
    payload: params.payload,
    filter: {
      must: [{ key: 'docId', match: { value: params.docId } }],
    },
  });
}

/**
 * Scroll chunks belonging to a document for admin preview, paginated by page and limit.
 * @param {{ qdrant?: QdrantClient, collection?: string, docId: string, page?: number, limit?: number }} params
 */
export async function scrollByDocId(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  const page = Math.max(1, params.page || 1);
  const limit = Math.max(1, Math.min(100, params.limit || 20));

  const collected = [];
  let offset = undefined;

  while (true) {
    const res = await qdrant.scroll(collection, {
      filter: {
        must: [{ key: 'docId', match: { value: params.docId } }],
      },
      limit: 100,
      offset,
      with_payload: true,
      with_vector: false,
    });

    const batch = res?.points || [];
    for (const pt of batch) {
      if (pt?.payload) {
        collected.push({
          id: pt.id,
          ...pt.payload,
        });
      }
    }

    if (!res?.next_page_offset || batch.length === 0) {
      break;
    }
    offset = res.next_page_offset;
  }

  collected.sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));
  const start = (page - 1) * limit;
  return {
    chunks: collected.slice(start, start + limit),
    total: collected.length,
    page,
    limit,
  };
}

/**
 * Search Qdrant with a mandatory filter.
 * @param {{
 *   qdrant?: QdrantClient,
 *   collection?: string,
 *   vector: number[],
 *   filter: Record<string, unknown>,
 *   topK?: number,
 *   minScore?: number,
 * }} params
 */
export async function searchChunks(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  const response = await qdrant.query(collection, {
    query: params.vector,
    filter: params.filter,
    limit: params.topK ?? 5,
    score_threshold: params.minScore ?? 0.0,
    with_payload: true,
  });

  const points = Array.isArray(response) ? response : response?.points || [];
  return points.map((hit) => ({
    docId: hit.payload?.docId,
    title: hit.payload?.title,
    page: hit.payload?.page,
    heading: hit.payload?.heading ?? null,
    text: hit.payload?.text,
    department: hit.payload?.department,
    classification_level: hit.payload?.classification_level,
    score: hit.score,
  }));
}

/**
 * Unfiltered metadata-only search for shadow retrieval (Admin Inspector and Compare view ONLY).
 * Explicitly excludes the `text` payload field in the Qdrant query so chunk text never leaves Qdrant.
 * @param {{
 *   qdrant?: QdrantClient,
 *   collection?: string,
 *   vector: number[],
 *   topK?: number,
 *   minScore?: number,
 * }} params
 */
export async function searchChunksMetadataOnly(params) {
  const env = getEnv();
  const qdrant = requireClient(params.qdrant);
  const collection = params.collection || env.QDRANT_COLLECTION;
  const response = await qdrant.query(collection, {
    query: params.vector,
    limit: params.topK ?? 5,
    score_threshold: params.minScore ?? 0.0,
    with_payload: { exclude: ['text'] },
  });

  const points = Array.isArray(response) ? response : response?.points || [];
  return points.map((hit) => ({
    docId: hit.payload?.docId,
    title: hit.payload?.title,
    page: hit.payload?.page,
    department: hit.payload?.department,
    classification_level: hit.payload?.classification_level,
    score: hit.score,
  }));
}
