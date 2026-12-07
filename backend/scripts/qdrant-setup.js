import { getEnv } from '../src/config/env.js';
import { ensureCollection, ensurePayloadIndexes } from '../src/services/qdrant.js';

async function main() {
  const env = getEnv();
  const colResult = await ensureCollection({
    collection: env.QDRANT_COLLECTION,
    dim: env.EMBEDDING_DIM,
  });
  const idxResult = await ensurePayloadIndexes({
    collection: env.QDRANT_COLLECTION,
  });
  process.stdout.write(
    `Qdrant setup complete: collection="${colResult.collection}" (created=${colResult.created}, dim=${colResult.dim}), indexes=[${idxResult.indexes.join(', ')}]\n`
  );
}

main().catch((err) => {
  process.stderr.write(`Qdrant setup failed: ${err.message}\n`);
  process.exit(1);
});
