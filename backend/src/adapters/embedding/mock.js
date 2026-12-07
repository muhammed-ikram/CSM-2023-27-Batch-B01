import { createHash } from 'node:crypto';

const DEFAULT_EMBEDDING_DIM = 768;
const TOKEN_RE = /[\p{L}\p{N}]+/gu;

/**
 * L2-normalize a numeric vector to unit length.
 * @param {number[]} vec
 * @returns {number[]}
 */
export function l2Normalize(vec) {
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    return vec.slice();
  }
  return vec.map((v) => v / norm);
}

/**
 * Deterministic signed feature hashing into `dim` buckets, then L2-normalized.
 * Texts that share words map to overlapping buckets and achieve higher cosine similarity.
 * @param {string} text
 * @param {number} dim
 * @returns {number[]}
 */
function featureHashVector(text, dim) {
  const vector = new Array(dim).fill(0);
  const normalized = String(text ?? '').toLowerCase();
  const tokens = normalized.match(TOKEN_RE);

  if (!tokens || tokens.length === 0) {
    const digest = createHash('sha256').update(`empty:${normalized}`).digest();
    const bucket = digest.readUInt32BE(0) % dim;
    vector[bucket] = 1;
    return vector;
  }

  for (const token of tokens) {
    const digest = createHash('sha256').update(token).digest();
    const bucket = digest.readUInt32BE(0) % dim;
    const sign = (digest[4] & 1) === 0 ? 1 : -1;
    vector[bucket] += sign;
  }

  // Fallback if signed collisions cancelled every bucket to zero
  const hasNonZero = vector.some((v) => v !== 0);
  if (!hasNonZero) {
    const digest = createHash('sha256').update(`fallback:${normalized}`).digest();
    const bucket = digest.readUInt32BE(0) % dim;
    vector[bucket] = 1;
    return vector;
  }

  return l2Normalize(vector);
}

/**
 * Create a deterministic feature-hashing mock embedding provider (768 dimensions by default).
 * @param {{ dim?: number }} [options]
 * @returns {import('./interface.js').EmbeddingProvider}
 */
export function createMockEmbeddingProvider(options = {}) {
  const dim = options.dim || DEFAULT_EMBEDDING_DIM;
  return {
    id: `mock-embedding-${dim}`,
    dim,
    async embed(texts, _options = { kind: 'query' }) {
      if (!Array.isArray(texts) || texts.length === 0) {
        return [];
      }
      return texts.map((text) => featureHashVector(String(text ?? ''), dim));
    },
  };
}
