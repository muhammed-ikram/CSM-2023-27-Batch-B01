import { randomBytes, randomUUID } from 'node:crypto';
import { getEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { createMockEmbeddingProvider } from '../src/adapters/embedding/mock.js';
import {
  ensureCollection,
  ensurePayloadIndexes,
  getQdrantClient,
  setPayloadByDocId,
  upsertChunks,
} from '../src/services/qdrant.js';
import { createRetrievalService } from '../src/services/retrieval/index.js';

const QUERY = 'Nimbus quarterly architecture roadmap budget review';

const TEST_DOCS = [
  {
    label: 'Eng Public',
    department: 'Engineering',
    classification_level: 0,
    text: 'Nimbus quarterly architecture roadmap budget review public engineering overview',
  },
  {
    label: 'Eng Internal',
    department: 'Engineering',
    classification_level: 1,
    text: 'Nimbus quarterly architecture roadmap budget review internal engineering runbook',
  },
  {
    label: 'Eng Confidential',
    department: 'Engineering',
    classification_level: 2,
    text: 'Nimbus quarterly architecture roadmap budget review confidential engineering secrets',
  },
  {
    label: 'HR Public',
    department: 'HR',
    classification_level: 0,
    text: 'Nimbus quarterly architecture roadmap budget review public hr leave handbook',
  },
  {
    label: 'HR Internal',
    department: 'HR',
    classification_level: 1,
    text: 'Nimbus quarterly architecture roadmap budget review internal hr onboarding notes',
  },
  {
    label: 'HR Confidential',
    department: 'HR',
    classification_level: 2,
    text: 'Nimbus quarterly architecture roadmap budget review confidential hr salary bands',
  },
  {
    label: 'All Public',
    department: 'all',
    classification_level: 0,
    text: 'Nimbus quarterly architecture roadmap budget review company wide public notice',
  },
];

function sortedEqual(actual, expected) {
  const a = [...actual].sort();
  const b = [...expected].sort();
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function main() {
  const env = getEnv();
  const qdrant = getQdrantClient();
  if (!qdrant) {
    process.stderr.write('FAIL: QDRANT_URL is not configured in backend/.env.\n');
    process.exit(1);
  }

  // Always use a throwaway collection name (never company_docs or test_manual)
  const collection = `test_${randomBytes(4).toString('hex')}`;
  if (collection === 'company_docs' || collection === 'test_manual') {
    throw new Error('Refusing to use protected collection name.');
  }

  const provider = createMockEmbeddingProvider({ dim: env.EMBEDDING_DIM });
  const policy = buildDefaultPolicy();
  const retrieval = createRetrievalService({
    env,
    embeddingProvider: provider,
    qdrant,
    collection,
    policy,
  });

  const rows = [];
  let allPassed = true;

  try {
    process.stdout.write(`Creating throwaway Qdrant collection: ${collection}\n`);
    await ensureCollection({ qdrant, collection, dim: env.EMBEDDING_DIM });
    await ensurePayloadIndexes({ qdrant, collection });

    const docIds = {};
    for (const item of TEST_DOCS) {
      const docId = randomUUID();
      docIds[item.label] = docId;
      const vectors = await provider.embed([item.text], { kind: 'document' });
      await upsertChunks({
        qdrant,
        collection,
        docId,
        title: item.label,
        department: item.department,
        classification_level: item.classification_level,
        chunks: [{ index: 0, text: item.text, page: 1, heading: item.label }],
        vectors,
      });
    }

    const scenarios = [
      {
        name: 'intern (Engineering)',
        user: { role: 'intern', department: 'Engineering' },
        expected: ['Eng Public', 'All Public'],
      },
      {
        name: 'employee (Engineering)',
        user: { role: 'employee', department: 'Engineering' },
        expected: ['Eng Public', 'Eng Internal', 'All Public'],
      },
      {
        name: 'manager (Engineering)',
        user: { role: 'manager', department: 'Engineering' },
        expected: ['Eng Public', 'Eng Internal', 'Eng Confidential', 'All Public'],
      },
      {
        name: 'employee (HR)',
        user: { role: 'employee', department: 'HR' },
        expected: ['HR Public', 'HR Internal', 'All Public'],
      },
      {
        name: 'admin (Engineering)',
        user: { role: 'admin', department: 'Engineering' },
        expected: TEST_DOCS.map((d) => d.label),
      },
    ];

    for (const s of scenarios) {
      const { chunks } = await retrieval.retrieveChunks({
        query: QUERY,
        user: s.user,
        topK: 10,
        minScore: 0.0,
      });
      const got = chunks.map((c) => c.title);
      const ok = sortedEqual(got, s.expected);
      if (!ok) allPassed = false;
      rows.push({
        scenario: s.name,
        returned: got.sort().join(', '),
        status: ok ? 'PASS' : 'FAIL',
      });
    }

    // PATCH classification of 'Eng Public' -> Confidential (2) and verify intern immediately loses access
    await setPayloadByDocId({
      qdrant,
      collection,
      docId: docIds['Eng Public'],
      payload: { classification_level: 2 },
    });

    const afterPatch = await retrieval.retrieveChunks({
      query: QUERY,
      user: { role: 'intern', department: 'Engineering' },
      topK: 10,
      minScore: 0.0,
    });
    const gotAfterPatch = afterPatch.chunks.map((c) => c.title);
    const patchOk = sortedEqual(gotAfterPatch, ['All Public']);
    if (!patchOk) allPassed = false;
    rows.push({
      scenario: 'intern (Eng) after PATCH Eng Public -> Confidential',
      returned: gotAfterPatch.sort().join(', '),
      status: patchOk ? 'PASS' : 'FAIL',
    });

    // Print readable table
    process.stdout.write('\n=== Phase 4c Live Qdrant Role-Filtered Retrieval Results ===\n');
    const col1W = Math.max(24, ...rows.map((r) => r.scenario.length)) + 2;
    const col2W = Math.max(16, ...rows.map((r) => r.returned.length)) + 2;
    process.stdout.write(
      `${'User / Scenario'.padEnd(col1W)} | ${'Returned Chunks'.padEnd(col2W)} | Result\n`
    );
    process.stdout.write(`${'-'.repeat(col1W)}-+-${'-'.repeat(col2W)}-+-------\n`);
    for (const r of rows) {
      process.stdout.write(
        `${r.scenario.padEnd(col1W)} | ${r.returned.padEnd(col2W)} | ${r.status}\n`
      );
    }
    process.stdout.write(`\nOverall: ${allPassed ? 'PASS' : 'FAIL'}\n`);
  } finally {
    try {
      await qdrant.deleteCollection(collection);
      process.stdout.write(`Cleaned up throwaway collection: ${collection}\n`);
    } catch (cleanupErr) {
      process.stderr.write(`Warning: failed to delete ${collection}: ${cleanupErr.message}\n`);
    }
  }

  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  process.stderr.write(`verify-phase4c-live failed: ${err.message}\n`);
  process.exit(1);
});
