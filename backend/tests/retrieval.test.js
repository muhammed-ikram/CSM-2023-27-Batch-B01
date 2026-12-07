import { describe, expect, it, vi } from 'vitest';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import { UnknownRoleError } from '../src/services/policy/index.js';
import { createRetrievalService } from '../src/services/retrieval/index.js';

describe('Role-filtered retrieval service', () => {
  it('embeds query with kind=query and passes exact mandatory Qdrant filter per role', async () => {
    const provider = createMockEmbeddingProvider();
    const embedSpy = vi.spyOn(provider, 'embed');
    const captured = [];

    const fakeQdrant = {
      query: vi.fn(async (collection, params) => {
        captured.push({ collection, params });
        return {
          points: [
            {
              score: 0.91,
              payload: {
                docId: 'd1',
                title: 'Engineering Guide',
                page: 1,
                heading: 'Setup',
                text: 'Public engineering setup guide',
                department: 'Engineering',
                classification_level: 0,
              },
            },
          ],
        };
      }),
    };

    const retrieval = createRetrievalService({
      embeddingProvider: provider,
      qdrant: fakeQdrant,
      collection: 'company_docs',
      policy: buildDefaultPolicy(),
    });

    // Intern in Engineering -> classification_level <= 0, department in [Engineering, all]
    const res = await retrieval.retrieveChunks({
      query: 'engineering setup guide',
      user: { role: 'intern', department: 'Engineering' },
      topK: 3,
      minScore: 0.1,
    });

    expect(embedSpy).toHaveBeenCalledWith(['engineering setup guide'], { kind: 'query' });
    expect(captured[0].params.limit).toBe(3);
    expect(captured[0].params.score_threshold).toBe(0.1);
    expect(captured[0].params.filter).toEqual({
      must: [
        { key: 'classification_level', range: { lte: 0 } },
        { key: 'department', match: { any: ['Engineering', 'all'] } },
      ],
    });
    expect(res.chunks).toEqual([
      {
        docId: 'd1',
        title: 'Engineering Guide',
        page: 1,
        heading: 'Setup',
        text: 'Public engineering setup guide',
        department: 'Engineering',
        classification_level: 0,
        score: 0.91,
      },
    ]);

    // Admin -> classification_level <= 2, NO department restriction
    await retrieval.retrieveChunks({
      query: 'salary bands',
      user: { role: 'admin', department: 'Engineering' },
    });
    expect(captured[1].params.filter).toEqual({
      must: [{ key: 'classification_level', range: { lte: 2 } }],
    });
  });

  it('throws UnknownRoleError for an unknown role (fail-closed)', async () => {
    const retrieval = createRetrievalService({
      embeddingProvider: createMockEmbeddingProvider(),
      qdrant: { query: vi.fn() },
      collection: 'company_docs',
      policy: buildDefaultPolicy(),
    });

    await expect(
      retrieval.retrieveChunks({
        query: 'anything',
        user: { role: 'superadmin', department: 'Engineering' },
      })
    ).rejects.toThrow(UnknownRoleError);
  });
});
