import { describe, expect, it, vi } from 'vitest';
import {
  deterministicPointId,
  ensureCollection,
  ensurePayloadIndexes,
  upsertChunks,
} from '../src/services/qdrant.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('Qdrant service helpers', () => {
  it('generates deterministic, unique UUID v5 point ids', () => {
    const idA0 = deterministicPointId('doc-1', 0);
    const idA0Again = deterministicPointId('doc-1', 0);
    const idA1 = deterministicPointId('doc-1', 1);
    const idB0 = deterministicPointId('doc-2', 0);

    expect(idA0).toMatch(UUID_RE);
    expect(idA0).toBe(idA0Again);
    expect(idA0).not.toBe(idA1);
    expect(idA0).not.toBe(idB0);
  });

  it('ensureCollection creates missing collection and fails loudly on dimension mismatch', async () => {
    const createCollection = vi.fn(async () => ({}));
    const getCollectionMissing = vi.fn(async () => {
      const err = new Error('Not found');
      err.status = 404;
      throw err;
    });

    const created = await ensureCollection({
      qdrant: { getCollection: getCollectionMissing, createCollection },
      collection: 'company_docs',
      dim: 768,
    });
    expect(created).toEqual({ collection: 'company_docs', created: true, dim: 768 });
    expect(createCollection).toHaveBeenCalledWith('company_docs', {
      vectors: { size: 768, distance: 'Cosine' },
    });

    const getCollectionWrongDim = vi.fn(async () => ({
      config: { params: { vectors: { size: 1536, distance: 'Cosine' } } },
    }));
    await expect(
      ensureCollection({
        qdrant: { getCollection: getCollectionWrongDim, createCollection },
        collection: 'company_docs',
        dim: 768,
      })
    ).rejects.toThrow(/1536.*768/);
  });

  it('ensurePayloadIndexes creates classification_level, department, and docId indexes', async () => {
    const createPayloadIndex = vi.fn(async () => ({}));
    await ensurePayloadIndexes({
      qdrant: { createPayloadIndex },
      collection: 'company_docs',
    });

    expect(createPayloadIndex).toHaveBeenCalledTimes(3);
    expect(createPayloadIndex).toHaveBeenNthCalledWith(1, 'company_docs', {
      field_name: 'classification_level',
      field_schema: 'integer',
      wait: true,
    });
    expect(createPayloadIndex).toHaveBeenNthCalledWith(2, 'company_docs', {
      field_name: 'department',
      field_schema: 'keyword',
      wait: true,
    });
    expect(createPayloadIndex).toHaveBeenNthCalledWith(3, 'company_docs', {
      field_name: 'docId',
      field_schema: 'keyword',
      wait: true,
    });
  });

  it('upsertChunks batches in sizes of 64 with exact payload fields', async () => {
    const upsertCalls = [];
    const qdrant = {
      upsert: vi.fn(async (collection, body) => {
        upsertCalls.push({ collection, count: body.points.length, first: body.points[0] });
      }),
    };

    const chunks = Array.from({ length: 130 }, (_, i) => ({
      index: i,
      text: `Chunk ${i}`,
      page: 1,
      heading: 'Intro',
    }));
    const vectors = chunks.map(() => [0.5, 0.5]);

    const res = await upsertChunks({
      qdrant,
      collection: 'company_docs',
      docId: 'doc-xyz',
      title: 'Guide',
      department: 'Engineering',
      classification_level: 1,
      chunks,
      vectors,
    });

    expect(res).toEqual({ upserted: 130 });
    expect(upsertCalls.map((c) => c.count)).toEqual([64, 64, 2]);
    expect(Object.keys(upsertCalls[0].first.payload).sort()).toEqual([
      'chunkIndex',
      'classification_level',
      'department',
      'docId',
      'heading',
      'page',
      'text',
      'title',
    ]);
  });
});
