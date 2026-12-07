import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env.js';
import { createEmbeddingProvider } from '../src/adapters/embedding/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const ROUTING_JSONL = path.join(REPO_ROOT, 'data', 'eval', 'routing.jsonl');
const OUTPUT_PATH = path.join(REPO_ROOT, 'data', 'eval', 'routing_embeddings.json');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function embedBatchWithCooldown(provider, batch, batchNum, totalBatches) {
  const waitScheduleMs = [15000, 30000, 65000];
  for (let attempt = 0; attempt <= waitScheduleMs.length; attempt += 1) {
    try {
      const vecs = await provider.embed(batch, { kind: 'query' });
      process.stdout.write(`  Batch ${batchNum}/${totalBatches} (${batch.length} prompts) embedded.\n`);
      return vecs;
    } catch (err) {
      const is429 = /429/.test(String(err?.message || '')) || err?.statusCode === 503;
      if (is429 && attempt < waitScheduleMs.length) {
        const waitMs = waitScheduleMs[attempt];
        process.stdout.write(
          `  Batch ${batchNum}/${totalBatches} hit 429 rate limit; waiting ${Math.round(waitMs / 1000)}s before retry...\n`
        );
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Batch ${batchNum} failed after cooldown retries.`);
}

async function main() {
  const env = getEnv();
  const provider = createEmbeddingProvider(env);

  const lines = (await readFile(ROUTING_JSONL, 'utf8'))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const prompts = lines.map((l) => JSON.parse(l));
  const batchSize = env.EMBED_BATCH_SIZE;
  const totalBatches = Math.ceil(prompts.length / batchSize);

  process.stdout.write(
    `Embedding ${prompts.length} routing prompts with provider=${env.EMBEDDING_PROVIDER} ` +
      `(${provider.id}, dim=${provider.dim}, batchSize=${batchSize}, batches=${totalBatches})...\n`
  );

  const vectors = [];
  for (let i = 0; i < prompts.length; i += batchSize) {
    const batchNum = Math.floor(i / batchSize) + 1;
    const batchTexts = prompts.slice(i, i + batchSize).map((p) => p.text);
    const batchVecs = await embedBatchWithCooldown(provider, batchTexts, batchNum, totalBatches);
    vectors.push(...batchVecs);
  }

  const payload = {
    embeddingProvider: env.EMBEDDING_PROVIDER,
    embeddingModel: env.EMBEDDING_PROVIDER === 'gemini' ? env.EMBEDDING_MODEL : provider.id,
    dim: provider.dim,
    count: prompts.length,
    items: prompts.map((p, i) => ({
      id: p.id,
      label: p.label,
      vector: vectors[i],
    })),
  };

  await writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  process.stdout.write(`Saved ${prompts.length} embeddings to ${OUTPUT_PATH}\n`);
}

main().catch((err) => {
  process.stderr.write(`embed-routing-data failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
