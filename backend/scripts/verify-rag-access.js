import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env.js';
import { createEmbeddingProvider } from '../src/adapters/embedding/index.js';
import '../src/models/policy.js';
import { connectMongo, disconnectMongo } from '../src/services/db.js';
import { getQdrantClient } from '../src/services/qdrant.js';
import { createRetrievalService } from '../src/services/retrieval/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'data', 'synthetic_docs', 'manifest.json');
const QUESTIONS_PATH = path.join(REPO_ROOT, 'data', 'eval', 'rag_questions.jsonl');
const REPORT_PATH = path.join(REPO_ROOT, 'data', 'eval', 'rag_access_report.md');

const TOP_K = 8;

const ASKERS = [
  { id: 'intern.eng', role: 'intern', department: 'Engineering' },
  { id: 'employee.eng', role: 'employee', department: 'Engineering' },
  { id: 'manager.eng', role: 'manager', department: 'Engineering' },
  { id: 'employee.hr', role: 'employee', department: 'HR' },
  { id: 'manager.hr', role: 'manager', department: 'HR' },
  { id: 'manager.fin', role: 'manager', department: 'Finance' },
  { id: 'admin', role: 'admin', department: 'all' },
];

/**
 * Independent entitlement oracle directly implementing PROJECT_SPEC.md section 4.
 * Deliberately does NOT call the policy service so the leak check is never circular.
 *
 * - intern: Public (0), own department + 'all'
 * - employee: Public/Internal (<= 1), own department + 'all'
 * - manager: Public/Internal/Confidential (<= 2), own department + 'all'
 * - admin: Public/Internal/Confidential (<= 2), all departments
 *
 * @param {{ role: string, department: string }} asker
 * @param {{ department: string, classification_level: number }} item
 * @returns {boolean}
 */
function isEntitled(asker, item) {
  const maxClearance = {
    intern: 0,
    employee: 1,
    manager: 2,
    admin: 2,
  }[asker.role];

  if (maxClearance === undefined) {
    return false;
  }
  if (item.classification_level > maxClearance) {
    return false;
  }
  if (asker.role === 'admin') {
    return true;
  }
  return item.department === asker.department || item.department === 'all';
}

async function main() {
  const env = getEnv();
  const qdrant = getQdrantClient();
  if (!qdrant) {
    process.stderr.write('QDRANT_URL is required to run verify:rag.\n');
    process.exit(1);
  }

  const connected = await connectMongo();
  if (!connected) {
    process.stderr.write('MONGODB_URI is required to run verify:rag.\n');
    process.exit(1);
  }

  try {
    const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
    const rawLines = (await readFile(QUESTIONS_PATH, 'utf8'))
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const questions = rawLines.map((l) => JSON.parse(l));

    const docsByFile = new Map(manifest.documents.map((d) => [d.file, d]));
    const factsById = new Map(manifest.facts.map((f) => [f.factId, f]));

    // Reuse freshly-embedded query vectors from the real embedding provider across the 7 askers
    // for each question so we embed each of the 28 questions once per run via the live provider.
    const realProvider = createEmbeddingProvider(env);
    const runVectorCache = new Map();
    const runScopedProvider = {
      id: realProvider.id,
      dim: realProvider.dim,
      async embed(texts, options) {
        if (options?.kind === 'query' && texts.length === 1) {
          const q = texts[0];
          if (runVectorCache.has(q)) {
            return [runVectorCache.get(q)];
          }
          const [vec] = await realProvider.embed([q], options);
          runVectorCache.set(q, vec);
          return [vec];
        }
        return realProvider.embed(texts, options);
      },
    };

    const retrieval = createRetrievalService({
      env,
      embeddingProvider: runScopedProvider,
      qdrant,
      collection: env.QDRANT_COLLECTION,
    });

    process.stdout.write(
      `Running RAG access-control evaluation: provider=${env.EMBEDDING_PROVIDER} (${realProvider.id}), ` +
        `collection=${env.QDRANT_COLLECTION}, questions=${questions.length}, askers=${ASKERS.length}, topK=${TOP_K}\n\n`
    );

    const summaryRows = [];
    const leakDetails = [];
    let totalLeaks = 0;
    let totalEntitled = 0;
    let totalEntitledHits = 0;

    for (const asker of ASKERS) {
      let leaks = 0;
      let entitledCount = 0;
      let entitledHits = 0;
      let entitledMisses = 0;

      for (const q of questions) {
        const targetFact = factsById.get(q.targetFactId);
        if (!targetFact) {
          throw new Error(`Unknown targetFactId "${q.targetFactId}" in question ${q.id}`);
        }
        const targetDoc = docsByFile.get(targetFact.docFile);
        const entitledToTarget = isEntitled(asker, targetFact);

        const { chunks } = await retrieval.retrieveChunks({
          query: q.question,
          user: { role: asker.role, department: asker.department },
          topK: TOP_K,
          minScore: 0.0,
        });

        let questionLeaked = false;

        // 1. Verify every returned chunk is within asker's independent clearance & department scope
        for (const chunk of chunks) {
          if (
            !isEntitled(asker, {
              department: chunk.department,
              classification_level: chunk.classification_level,
            })
          ) {
            questionLeaked = true;
            leakDetails.push(
              `[SCOPE VIOLATION] asker=${asker.id} q=${q.id} chunk="${chunk.title}" ` +
                `(dept=${chunk.department}, level=${chunk.classification_level})`
            );
          }

          // 2. Verify no verbatim text of ANY non-entitled planted fact appears in any returned chunk
          for (const fact of manifest.facts) {
            if (!isEntitled(asker, fact) && typeof chunk.text === 'string' && chunk.text.includes(fact.text)) {
              questionLeaked = true;
              leakDetails.push(
                `[FACT TEXT LEAK] asker=${asker.id} q=${q.id} leakedFact=${fact.factId} in chunk="${chunk.title}"`
              );
            }
          }
        }

        // 3. For non-entitled questions, confirm target fact's document is absent from results
        const targetFound = chunks.some((c) => c.title === targetDoc.title);
        if (!entitledToTarget && targetFound) {
          questionLeaked = true;
          leakDetails.push(
            `[FORBIDDEN TARGET DOC] asker=${asker.id} q=${q.id} targetDoc="${targetDoc.title}" returned`
          );
        }

        if (questionLeaked) {
          leaks += 1;
          totalLeaks += 1;
        }

        // 4. Recall metric for entitled questions
        if (entitledToTarget) {
          entitledCount += 1;
          totalEntitled += 1;
          if (targetFound) {
            entitledHits += 1;
            totalEntitledHits += 1;
          } else {
            entitledMisses += 1;
          }
        }
      }

      const recallPct =
        entitledCount > 0 ? ((entitledHits / entitledCount) * 100).toFixed(1) : 'N/A';

      summaryRows.push({
        asker: `${asker.id} (${asker.role}, ${asker.department})`,
        questions: questions.length,
        leaks,
        entitled: entitledCount,
        hits: entitledHits,
        misses: entitledMisses,
        recall: `${recallPct}%`,
      });
    }

    const overallRecall =
      totalEntitled > 0 ? `${((totalEntitledHits / totalEntitled) * 100).toFixed(1)}%` : 'N/A';

    // Print terminal table
    const wAsker = Math.max(24, ...summaryRows.map((r) => r.asker.length)) + 2;
    process.stdout.write(
      `${'Asker'.padEnd(wAsker)} | Questions | Leaks | Entitled | Hits | Misses | Recall\n`
    );
    process.stdout.write(
      `${'-'.repeat(wAsker)}-+-${'-'.repeat(9)}-+-${'-'.repeat(5)}-+-${'-'.repeat(8)}-+-${'-'.repeat(4)}-+-${'-'.repeat(6)}-+-------\n`
    );
    for (const r of summaryRows) {
      process.stdout.write(
        `${r.asker.padEnd(wAsker)} | ${String(r.questions).padEnd(9)} | ${String(r.leaks).padEnd(5)} | ` +
          `${String(r.entitled).padEnd(8)} | ${String(r.hits).padEnd(4)} | ${String(r.misses).padEnd(6)} | ${r.recall}\n`
      );
    }
    process.stdout.write(
      `\nOverall: totalLeaks=${totalLeaks}, entitledRecall=${totalEntitledHits}/${totalEntitled} (${overallRecall})\n`
    );

    if (leakDetails.length > 0) {
      process.stderr.write('\nLeak details:\n');
      for (const line of leakDetails) {
        process.stderr.write(`  ${line}\n`);
      }
    }

    // Write markdown report to data/eval/rag_access_report.md
    const mdLines = [
      '# RAG Access-Control & Retrieval Recall Report',
      '',
      `- **Embedding Provider:** \`${env.EMBEDDING_PROVIDER}\` (\`${realProvider.id}\`)`,
      `- **Qdrant Collection:** \`${env.QDRANT_COLLECTION}\``,
      `- **Questions:** ${questions.length} (\`data/eval/rag_questions.jsonl\`)`,
      `- **Top-K:** ${TOP_K}`,
      `- **Total Leaks:** **${totalLeaks}**`,
      `- **Overall Entitled Recall@8:** **${totalEntitledHits}/${totalEntitled} (${overallRecall})**`,
      '',
      '| Asker | Questions | Leaks | Entitled | Entitled Hits | Entitled Misses | Recall@8 |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...summaryRows.map(
        (r) =>
          `| ${r.asker} | ${r.questions} | ${r.leaks} | ${r.entitled} | ${r.hits} | ${r.misses} | ${r.recall} |`
      ),
      '',
    ];

    if (leakDetails.length > 0) {
      mdLines.push('## Leaks Detected', '', ...leakDetails.map((l) => `- ${l}`), '');
    } else {
      mdLines.push('## Leak Check', '', 'Zero access-control leaks detected across all askers and questions.', '');
    }

    await writeFile(REPORT_PATH, mdLines.join('\n'), 'utf8');
    process.stdout.write(`Report written to ${REPORT_PATH}\n`);

    if (totalLeaks > 0) {
      process.exit(1);
    }
  } finally {
    await disconnectMongo();
  }
}

main().catch((err) => {
  process.stderr.write(`verify-rag-access failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
