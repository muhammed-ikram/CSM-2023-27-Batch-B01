import { createHash } from 'node:crypto';

const EMBEDDING_DIM = 768;

/**
 * Deterministically map a text string into a normalized 768-dimension vector.
 * @param {string} text
 * @param {'document' | 'query'} kind
 * @returns {number[]}
 */
function hashToVector(text, kind) {
  const vector = new Array(EMBEDDING_DIM);
  let normSq = 0;

  // Generate 768 floats from chained SHA-256 blocks
  let seed = createHash('sha256').update(`${kind}:${text}`).digest();
  for (let i = 0; i < EMBEDDING_DIM; i += 1) {
    const offset = (i % 8) * 4;
    if (i > 0 && i % 8 === 0) {
      seed = createHash('sha256').update(seed).digest();
    }
    const intVal = seed.readInt32BE(offset);
    const val = intVal / 0x7fffffff;
    vector[i] = val;
    normSq += val * val;
  }

  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < EMBEDDING_DIM; i += 1) {
    vector[i] = vector[i] / norm;
  }
  return vector;
}

/**
 * Create a deterministic mock embedding provider (768 dimensions).
 * @returns {import('./interface.js').EmbeddingProvider}
 */
export function createMockEmbeddingProvider() {
  return {
    id: 'mock-embedding-768',
    dim: EMBEDDING_DIM,
    async embed(texts, options = { kind: 'query' }) {
      const kind = options?.kind || 'query';
      return texts.map((text) => hashToVector(String(text ?? ''), kind));
    },
  };
}
