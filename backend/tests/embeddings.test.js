import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { createGeminiEmbeddingProvider } from '../src/adapters/embedding/gemini.js';

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

function norm(a) {
  return Math.sqrt(dot(a, a));
}

describe('Mock feature-hashing embedding provider', () => {
  it('is deterministic, 768 dimensions, unit length, and scores similar texts higher', async () => {
    const provider = createMockEmbeddingProvider();
    expect(provider.dim).toBe(768);

    const [v1, v2, v3] = await provider.embed(
      [
        'Project Falcon engineering deployment checklist',
        'engineering deployment guide for Project Falcon',
        'quarterly payroll tax compliance handbook',
      ],
      { kind: 'document' }
    );
    const [v1Repeat] = await provider.embed(
      ['Project Falcon engineering deployment checklist'],
      { kind: 'query' }
    );

    expect(v1).toHaveLength(768);
    expect(v1).toEqual(v1Repeat);
    expect(norm(v1)).toBeCloseTo(1.0, 6);
    expect(norm(v2)).toBeCloseTo(1.0, 6);
    expect(norm(v3)).toBeCloseTo(1.0, 6);

    const simRelated = dot(v1, v2);
    const simUnrelated = dot(v1, v3);
    expect(simRelated).toBeGreaterThan(simUnrelated);
    expect(simRelated).toBeGreaterThan(0.4);
  });
});

describe('Gemini embedding provider', () => {
  it('batches requests, sends exact model/taskType/dimension, and L2-normalizes vectors', async () => {
    const calls = [];
    const fakeClient = {
      models: {
        embedContent: vi.fn(async (params) => {
          calls.push(params);
          return {
            embeddings: params.contents.map((_, idx) => ({
              values: Array.from({ length: 768 }, (__, j) => (j === idx ? 3 : 0)),
            })),
          };
        }),
      },
    };

    const provider = createGeminiEmbeddingProvider({
      model: 'gemini-embedding-001',
      dim: 768,
      batchSize: 2,
      client: fakeClient,
      sleep: async () => {},
    });

    const docVecs = await provider.embed(['a', 'b', 'c', 'd', 'e'], { kind: 'document' });
    expect(docVecs).toHaveLength(5);
    expect(calls).toHaveLength(3);
    expect(calls[0].contents).toEqual(['a', 'b']);
    expect(calls[1].contents).toEqual(['c', 'd']);
    expect(calls[2].contents).toEqual(['e']);
    expect(calls[0].model).toBe('gemini-embedding-001');
    expect(calls[0].config).toEqual({
      outputDimensionality: 768,
      taskType: 'RETRIEVAL_DOCUMENT',
    });
    expect(norm(docVecs[0])).toBeCloseTo(1.0, 6);

    const queryVecs = await provider.embed(['search query'], { kind: 'query' });
    expect(queryVecs).toHaveLength(1);
    expect(calls[3].config).toEqual({
      outputDimensionality: 768,
      taskType: 'RETRIEVAL_QUERY',
    });
  });

  it('retries on 429 with exponential backoff and succeeds', async () => {
    const delays = [];
    let attempts = 0;
    const fakeClient = {
      models: {
        embedContent: vi.fn(async () => {
          attempts += 1;
          if (attempts < 3) {
            const err = new Error('Too Many Requests');
            err.status = 429;
            throw err;
          }
          return {
            embeddings: [{ values: Array.from({ length: 768 }, (_, i) => (i === 0 ? 5 : 0)) }],
          };
        }),
      },
    };

    const provider = createGeminiEmbeddingProvider({
      client: fakeClient,
      baseDelayMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const [vec] = await provider.embed(['retry test'], { kind: 'query' });
    expect(attempts).toBe(3);
    expect(delays).toEqual([100, 200]);
    expect(norm(vec)).toBeCloseTo(1.0, 6);
  });

  it('fails clearly after 5 retries and never includes input text in errors', async () => {
    const secretText = 'SUPER_SECRET_DOCUMENT_TEXT_DO_NOT_LEAK_999';
    const fakeClient = {
      models: {
        embedContent: vi.fn(async () => {
          const err = new Error(`429 rate limited while embedding: ${secretText}`);
          err.status = 429;
          throw err;
        }),
      },
    };

    const provider = createGeminiEmbeddingProvider({
      client: fakeClient,
      maxRetries: 5,
      sleep: async () => {},
    });

    let caught = null;
    try {
      await provider.embed([secretText], { kind: 'document' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeTruthy();
    expect(fakeClient.models.embedContent).toHaveBeenCalledTimes(5);
    expect(caught.message).toContain('5 attempt(s)');
    expect(caught.message).toContain('429');
    expect(caught.message).not.toContain(secretText);
  });

  it('fails fast in env validation when EMBEDDING_PROVIDER=gemini and GEMINI_API_KEY is missing', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'test',
        EMBEDDING_PROVIDER: 'gemini',
        GEMINI_API_KEY: '',
      })
    ).toThrow(/GEMINI_API_KEY/);
  });
});
