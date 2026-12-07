import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { getEnv } from '../src/config/env.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import { computeCost, loadRouterWeights, routePrompt } from '../src/services/routing/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const DEMO_CASES = [
  {
    label: 'Simple grammar fix',
    text: 'Fix grammar: The team have finish the report.',
    entities: [],
    chunks: [],
  },
  {
    label: 'Simple policy lookup',
    text: 'How many paid annual leave days do Nimbus employees receive per year?',
    entities: [],
    chunks: [{ classification_level: 0 }],
  },
  {
    label: 'Simple translation',
    text: 'Translate "Welcome to Nimbus Tech Solutions" into Spanish.',
    entities: [],
    chunks: [],
  },
  {
    label: 'Simple extract w/ PERSON',
    text: 'Extract the email address for <PERSON_1> from this line.',
    entities: [{ type: 'PERSON' }, { type: 'EMAIL' }],
    chunks: [],
  },
  {
    label: 'Medium summarize',
    text: 'Summarize the attached Q3 travel expense policy in 4 bullet points for managers.',
    entities: [],
    chunks: [{ classification_level: 1 }],
    attachments: 1,
  },
  {
    label: 'Medium explain',
    text: 'Explain why AES-256-GCM is preferred over AES-CBC for vault encryption.',
    entities: [],
    chunks: [],
  },
  {
    label: 'Medium email draft',
    text: 'Draft a polite follow-up email to <CLIENT_1> after yesterday product demo with <PERSON_1>.',
    entities: [{ type: 'CLIENT' }, { type: 'PERSON' }],
    chunks: [],
  },
  {
    label: 'Medium compare',
    text: 'Compare NimbusFlow Starter plan and Growth plan features for a retail prospect.',
    entities: [{ type: 'PRODUCT' }],
    chunks: [{ classification_level: 0 }],
  },
  {
    label: 'Complex architecture plan',
    text: 'Design an end-to-end architecture for zero-downtime migration of Project Falcon billing to Go with rollback criteria.',
    entities: [{ type: 'PROJECT_CODE' }],
    chunks: [{ classification_level: 1 }],
  },
  {
    label: 'Complex multi-source analysis',
    text: 'Analyze Kestrel Logistics renewal risk across Finance, Sales, and Engineering and recommend a 90-day retention strategy with trade-offs.',
    entities: [{ type: 'CLIENT' }],
    chunks: [{ classification_level: 1 }, { classification_level: 1 }],
  },
  {
    label: 'Complex + AADHAAR (forced)',
    text: 'Analyze compensation calibration and recommend retention adjustments for <PERSON_1> with Aadhaar <AADHAAR_1>.',
    entities: [{ type: 'PERSON' }, { type: 'AADHAAR' }],
    chunks: [],
  },
  {
    label: 'Medium + Confidential chunk (forced)',
    text: 'Summarize the Senior Software Engineer salary band from our HR compensation records.',
    entities: [{ type: 'AMOUNT' }],
    chunks: [{ classification_level: 2 }],
  },
];

async function main() {
  const env = getEnv();
  const policy = buildDefaultPolicy();
  const weights = loadRouterWeights();

  // Look up matching vectors from routing_embeddings.json when available, else null (heuristic)
  let embByText = new Map();
  try {
    const lines = (await readFile(path.join(REPO_ROOT, 'data', 'eval', 'routing.jsonl'), 'utf8'))
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const embFile = JSON.parse(
      await readFile(path.join(REPO_ROOT, 'data', 'eval', 'routing_embeddings.json'), 'utf8')
    );
    const vecById = new Map(embFile.items.map((x) => [x.id, x.vector]));
    for (const row of lines) {
      if (vecById.has(row.id)) embByText.set(row.text, vecById.get(row.id));
    }
  } catch {
    embByText = new Map();
  }

  process.stdout.write('=== Phase 5 Routing Demo (12 Sample Prompts) ===\n\n');
  const header =
    `${'Case'.padEnd(36)} | ${'Tier'.padEnd(6)} | ${'Task'.padEnd(9)} | Heur  | Clf   | Blend | Sens  | Forced | Reasons\n`;
  process.stdout.write(header);
  process.stdout.write('-'.repeat(130) + '\n');

  const silentLogger = pino({ level: 'silent' });
  for (const item of DEMO_CASES) {
    const decision = routePrompt({
      text: item.text,
      embedding: embByText.get(item.text) || null,
      attachmentCount: item.attachments || 0,
      retrievedChunks: item.chunks,
      entities: item.entities,
      policy,
      env,
      weights,
      logger: silentLogger,
    });
    const clfStr =
      decision.complexity.classifier === null ? 'n/a  ' : decision.complexity.classifier.toFixed(3);
    process.stdout.write(
      `${item.label.padEnd(36)} | ${decision.tier.padEnd(6)} | ${decision.taskType.padEnd(9)} | ` +
        `${decision.complexity.heuristic.toFixed(3)} | ${clfStr} | ${decision.complexity.blended.toFixed(3)} | ` +
        `${decision.sensitivity.score.toFixed(3)} | ${String(decision.sensitivity.forced).padEnd(6)} | ` +
        `${decision.reasons.join('; ')}\n`
    );
  }

  process.stdout.write('\n=== Cost Examples (1,500 input tokens, 500 output tokens) ===\n');
  for (const scenario of [
    { name: 'Small tier (simple or sensitivity-forced)', tier: 'small', tokensIn: 1500, tokensOut: 500 },
    { name: 'Medium tier (moderate summary/email)', tier: 'medium', tokensIn: 1500, tokensOut: 500 },
    { name: 'Large tier (complex multi-step analysis)', tier: 'large', tokensIn: 1500, tokensOut: 500 },
  ]) {
    const c = computeCost(scenario);
    process.stdout.write(
      `  - ${scenario.name.padEnd(44)} actual=$${c.actual.toFixed(6)}  baseline=$${c.baseline.toFixed(6)}  savings=$${c.savings.toFixed(6)}\n`
    );
  }
}

main().catch((err) => {
  process.stderr.write(`demo-phase5 failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
