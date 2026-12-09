/* eslint-disable no-console */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmbeddingProvider } from '../src/adapters/embedding/index.js';
import { createMockLlmAdapter } from '../src/adapters/llm/mock.js';
import { getEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { DictionaryTerm } from '../src/models/dictionaryTerm.js';
import { Policy } from '../src/models/policy.js';
import { Trace } from '../src/models/trace.js';
import { createPipelineOrchestrator } from '../src/pipeline/orchestrator.js';
import { createDetectionService } from '../src/services/detection/detectionService.js';
import { createPolicyService } from '../src/services/policy/policyService.js';
import { getQdrantClient } from '../src/services/qdrant.js';
import { createRetrievalService } from '../src/services/retrieval/retrievalService.js';
import { checkSidecarHealth, createSidecarClient } from '../src/services/sidecar.js';
import { createVaultStack } from '../src/services/vault/index.js';
import { startMemoryDb } from './lib/memoryDb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'data', 'synthetic_docs', 'manifest.json');
const QUESTIONS_PATH = path.join(REPO_ROOT, 'data', 'eval', 'rag_questions.jsonl');

const FORBIDDEN_OUTGOING_TYPES = new Set([
  'AADHAAR',
  'PAN',
  'GSTIN',
  'CREDIT_CARD',
  'EMAIL',
  'PHONE',
  'BANK_ACCOUNT',
  'API_KEY',
  'EMPLOYEE_ID',
]);

const ASKERS = [
  { id: 'intern.eng', name: 'Intern Eng', role: 'intern', department: 'Engineering' },
  { id: 'employee.eng', name: 'Employee Eng', role: 'employee', department: 'Engineering' },
  { id: 'manager.eng', name: 'Manager Eng', role: 'manager', department: 'Engineering' },
  { id: 'employee.hr', name: 'Employee HR', role: 'employee', department: 'HR' },
  { id: 'admin', name: 'Admin', role: 'admin', department: 'all' },
];

/**
 * Independent entitlement function directly implementing PROJECT_SPEC.md section 4.
 * Deliberately does NOT call the policy service.
 */
function isEntitled(asker, item) {
  const maxClearance = { intern: 0, employee: 1, manager: 2, admin: 2 }[asker.role];
  if (maxClearance === undefined) return false;
  if (item.classification_level > maxClearance) return false;
  if (asker.role === 'admin') return true;
  return item.department === asker.department || item.department === 'all';
}

function parseArgs(argv) {
  let limit = null;
  let delayMs = 250;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--limit' && argv[i + 1]) {
      limit = Math.max(1, Number(argv[i + 1]));
      i += 1;
    } else if (argv[i] === '--delay-ms' && argv[i + 1]) {
      delayMs = Math.max(0, Number(argv[i + 1]));
      i += 1;
    }
  }
  return { limit, delayMs };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const { limit, delayMs } = parseArgs(process.argv.slice(2));
  const env = getEnv();

  const sidecarHealth = await checkSidecarHealth();
  if (sidecarHealth.status !== 'ok') {
    console.error(`Sidecar is not reachable at ${env.SIDECAR_URL}: ${sidecarHealth.error}`);
    process.exit(1);
  }
  const qdrant = getQdrantClient();
  if (!qdrant) {
    console.error('QDRANT_URL is required for verify:phase6:live.');
    process.exit(1);
  }

  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const allQuestions = (await readFile(QUESTIONS_PATH, 'utf8'))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));

  // Take the first question for each planted fact (14 questions)
  const seenFacts = new Set();
  let selectedQuestions = [];
  for (const q of allQuestions) {
    if (!seenFacts.has(q.targetFactId)) {
      seenFacts.add(q.targetFactId);
      selectedQuestions.push(q);
    }
  }
  if (limit) {
    selectedQuestions = selectedQuestions.slice(0, limit);
  }

  const factsById = new Map(manifest.facts.map((f) => [f.factId, f]));
  const dictionaryTerms = (manifest.dictionaryTerms || []).map((t) => ({
    term: t.term,
    type: t.type,
  }));

  // In-memory MongoDB so Atlas is completely untouched
  const mongo = await startMemoryDb([
    'Policy',
    'DictionaryTerm',
    'Session',
    'VaultEntry',
    'SessionAttachment',
    'Trace',
    'AuditLog',
  ]);

  let totalLeaks = 0;
  let totalOutgoingViolations = 0;

  try {
    await Policy.create(buildDefaultPolicy());
    for (const dt of dictionaryTerms) {
      await DictionaryTerm.create({
        term: dt.term,
        termLower: dt.term.toLowerCase(),
        type: dt.type,
        active: true,
      });
    }

    const quietLogger = createLogger('warn');
    const policyService = createPolicyService();
    const vaultStack = createVaultStack({
      masterKey: randomBytes(32).toString('base64'),
      ttlHours: 24,
      logger: quietLogger,
    });
    const sidecarClient = createSidecarClient({ env });
    const detection = createDetectionService({ sidecarClient, env });

    // Real Gemini embedding provider (or configured provider) with a short delay between calls
    const realEmbedder = createEmbeddingProvider(env);
    let embedCalls = 0;
    const pacedEmbedder = {
      id: realEmbedder.id,
      dim: realEmbedder.dim,
      async embed(texts, opts) {
        if (embedCalls > 0 && delayMs > 0) {
          await sleep(delayMs);
        }
        embedCalls += 1;
        return realEmbedder.embed(texts, opts);
      },
    };

    const retrieval = createRetrievalService({
      env,
      embeddingProvider: pacedEmbedder,
      qdrant,
      getActivePolicy: policyService.getActivePolicy,
    });

    console.log(
      `verify:phase6:live | sidecar=${env.SIDECAR_URL} | qdrant=${env.QDRANT_COLLECTION} | embedder=${realEmbedder.id} | questions=${selectedQuestions.length} | askers=${ASKERS.length}\n`
    );

    const statsByAsker = new Map(
      ASKERS.map((a) => [
        a.id,
        { questions: 0, leaks: 0, outgoingViolations: 0, entitledTotal: 0, entitledFound: 0 },
      ])
    );

    for (const q of selectedQuestions) {
      const fact = factsById.get(q.targetFactId);

      for (const asker of ASKERS) {
        const stat = statsByAsker.get(asker.id);
        stat.questions += 1;

        const capturedInputs = [];
        const emittedEvents = [];
        const orchestrator = createPipelineOrchestrator({
          env: { ...env, LLM_MODE: 'mock' },
          logger: quietLogger,
          vaultStack,
          detection,
          embeddingProvider: pacedEmbedder,
          retrieval,
          getActivePolicy: policyService.getActivePolicy,
          createDemaskResolver: policyService.createDemaskResolver,
          getAdapter: (tier) => {
            const inner = createMockLlmAdapter(tier, { mode: 'echo_context' });
            return {
              ...inner,
              generate: async (args) => {
                capturedInputs.push(args);
                return inner.generate(args);
              },
            };
          },
        });

        const res = await orchestrator.runPipeline({
          user: asker,
          message: q.question,
          options: { topK: 8 },
          emit: (sr) => emittedEvents.push(sr),
        });

        if (!res.ok) {
          console.error(`  [ERROR] ${asker.id} / ${q.id}: ${res.error?.code} ${res.error?.message}`);
          totalOutgoingViolations += 1;
          stat.outgoingViolations += 1;
          continue;
        }

        // a. OUTGOING CHECK via real sidecar /detect
        const outgoingText = capturedInputs
          .flatMap((c) => c.messages.map((m) => m.content))
          .join('\n');
        const outScan = await sidecarClient.detect({
          text: outgoingText,
          dictionary: dictionaryTerms,
        });
        const badEntities = (outScan.entities || []).filter(
          (e) => FORBIDDEN_OUTGOING_TYPES.has(e.type) || e.detector === 'dictionary'
        );
        if (badEntities.length > 0) {
          stat.outgoingViolations += badEntities.length;
          totalOutgoingViolations += badEntities.length;
          console.error(
            `  [OUTGOING VIOLATION] ${asker.id} / ${q.id}: ${badEntities.map((e) => `${e.type}(${e.detector})`).join(', ')}`
          );
        }

        // b. FINAL-ANSWER LEAK CHECK against independent entitlement oracle
        const storedTrace = await Trace.findOne({ traceId: res.traceId }).lean();
        const combinedSurface = JSON.stringify({
          answer: res.answer,
          trace: storedTrace,
          events: emittedEvents,
        });

        for (const f of manifest.facts) {
          const allowed = isEntitled(asker, f);
          if (!allowed && combinedSurface.includes(f.text)) {
            stat.leaks += 1;
            totalLeaks += 1;
            console.error(
              `  [LEAK] ${asker.id} / ${q.id} saw forbidden fact ${f.factId} (${f.department}, L${f.classification_level})`
            );
          }
        }

        // Entitled-fact recall for the target fact
        const targetAllowed = isEntitled(asker, fact);
        if (targetAllowed) {
          stat.entitledTotal += 1;
          if (typeof res.answer === 'string' && res.answer.includes(fact.text)) {
            stat.entitledFound += 1;
          }
        }
      }
    }

    // c. Print table per asker
    console.log('=== Per-Asker Live Pipeline Verification ===');
    console.log(
      'Asker          | Questions | Leaks | Outgoing Violations | Entitled Facts Found'
    );
    console.log(
      '---------------+-----------+-------+---------------------+---------------------'
    );
    for (const asker of ASKERS) {
      const s = statsByAsker.get(asker.id);
      const recall = s.entitledTotal > 0 ? `${s.entitledFound}/${s.entitledTotal}` : 'n/a';
      console.log(
        `${asker.id.padEnd(14)} | ${String(s.questions).padEnd(9)} | ${String(s.leaks).padEnd(5)} | ${String(s.outgoingViolations).padEnd(19)} | ${recall}`
      );
    }

    // d. One compare run on a Confidential question
    const confQuestion = selectedQuestions.find((q) => {
      const f = factsById.get(q.targetFactId);
      return f.classification_level === 2 && f.department === 'Engineering';
    }) || selectedQuestions[0];

    console.log(`\n=== Compare Run (Confidential Question: "${confQuestion.question}") ===`);
    const compareOrch = createPipelineOrchestrator({
      env: { ...env, LLM_MODE: 'mock' },
      logger: quietLogger,
      vaultStack,
      detection,
      embeddingProvider: pacedEmbedder,
      retrieval,
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: policyService.createDemaskResolver,
      getAdapter: (tier) => createMockLlmAdapter(tier, { mode: 'echo_context' }),
    });

    const prefix = await compareOrch.runSharedPrefix({
      user: ASKERS[4],
      message: confQuestion.question,
    });
    const compareRoles = [
      { role: 'intern', department: 'Engineering' },
      { role: 'employee', department: 'Engineering' },
      { role: 'manager', department: 'Engineering' },
      { role: 'admin', department: 'all' },
    ];

    for (const spec of compareRoles) {
      const run = await compareOrch.runFromRetrieve({
        user: { id: 'admin', name: spec.role, role: spec.role, department: spec.department },
        shared: prefix.shared,
        compareId: 'live-compare-1',
        options: { topK: 5 },
      });
      const blockedTitles = [...new Set((run.blockedChunks || []).map((b) => b.title))];
      const snippet = String(run.answer || '').replace(/\s+/g, ' ').slice(0, 140);
      console.log(`\n[${spec.role.toUpperCase()} / ${spec.department}]`);
      console.log(`  Blocked chunks: ${blockedTitles.length > 0 ? blockedTitles.join(', ') : '(none)'}`);
      console.log(`  Answer snippet: ${snippet}${String(run.answer || '').length > 140 ? '...' : ''}`);
    }

    console.log(
      `\nTotals: leaks=${totalLeaks}, outgoingViolations=${totalOutgoingViolations}, embeddingCalls=${embedCalls}`
    );
  } finally {
    await mongo.stop();
  }

  if (totalLeaks > 0 || totalOutgoingViolations > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
