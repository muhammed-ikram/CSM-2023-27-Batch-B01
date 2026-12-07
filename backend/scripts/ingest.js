import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env.js';
import { Document } from '../src/models/document.js';
import '../src/models/auditLog.js';
import '../src/models/dictionaryTerm.js';
import { connectMongo, disconnectMongo } from '../src/services/db.js';
import { createDictionaryTerm, DictionaryError } from '../src/services/dictionary/dictionaryService.js';
import {
  createDocumentService,
  DocumentServiceError,
} from '../src/services/documents/documentService.js';
import { ensureCollection, ensurePayloadIndexes } from '../src/services/qdrant.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SYNTHETIC_DIR = path.join(REPO_ROOT, 'data', 'synthetic_docs');
const MANIFEST_PATH = path.join(SYNTHETIC_DIR, 'manifest.json');

const ACTOR_ID = 'seed-script';

/**
 * Run the synthetic document and dictionary ingestion CLI.
 * @param {string[]} argv
 */
export async function runIngestCli(argv = process.argv.slice(2)) {
  const args = new Set(argv);
  const yes = args.has('--yes');
  const reset = args.has('--reset');
  const allowMock = args.has('--allow-mock');

  const env = getEnv();
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const docs = manifest.documents || [];
  const dictTerms = manifest.dictionary || [];

  process.stdout.write(
    `Ingest config: provider=${env.EMBEDDING_PROVIDER}, model=${env.EMBEDDING_MODEL}, collection=${env.QDRANT_COLLECTION}\n`
  );

  // Safety guard: refuse mock embeddings into company_docs unless --allow-mock
  if (env.EMBEDDING_PROVIDER === 'mock' && env.QDRANT_COLLECTION === 'company_docs' && !allowMock) {
    process.stderr.write(
      'Refusing to ingest with EMBEDDING_PROVIDER=mock into QDRANT_COLLECTION=company_docs. ' +
        'Switch EMBEDDING_PROVIDER=gemini or pass --allow-mock to override.\n'
    );
    process.exit(1);
  }

  // Dry-run unless --yes is explicitly provided
  if (!yes) {
    process.stdout.write(
      `\nDry run (pass --yes to execute writes):\n` +
        `  - Manifest: ${MANIFEST_PATH}\n` +
        `  - Reset manifest documents first: ${reset ? 'yes' : 'no'}\n` +
        `  - Dictionary terms to seed (skip existing): ${dictTerms.length}\n` +
        `  - Documents to ingest: ${docs.length}\n`
    );
    for (const d of docs) {
      process.stdout.write(
        `    * ${d.file} [${d.department}, level=${d.classification_level}] — ${d.title}\n`
      );
    }
    process.stdout.write('\nRe-run with --yes to perform ingestion.\n');
    return;
  }

  const connected = await connectMongo();
  if (!connected) {
    process.stderr.write('MONGODB_URI is required to run ingest.\n');
    process.exit(1);
  }

  const documentService = createDocumentService({ env });
  const rows = [];
  let failedCount = 0;

  try {
    await ensureCollection({ collection: env.QDRANT_COLLECTION, dim: env.EMBEDDING_DIM });
    await ensurePayloadIndexes({ collection: env.QDRANT_COLLECTION });

    // Seed dictionary terms (idempotent: skip duplicates)
    let dictCreated = 0;
    let dictSkipped = 0;
    for (const item of dictTerms) {
      try {
        await createDictionaryTerm({ term: item.term, type: item.type });
        dictCreated += 1;
      } catch (err) {
        if (err instanceof DictionaryError && err.statusCode === 409) {
          dictSkipped += 1;
        } else {
          throw err;
        }
      }
    }
    process.stdout.write(
      `Dictionary terms: ${dictCreated} created, ${dictSkipped} already existed.\n`
    );

    // Optional --reset: delete ONLY documents belonging to this manifest (never the whole collection)
    if (reset) {
      const manifestShas = new Set();
      const manifestTitles = new Set(docs.map((d) => d.title));
      for (const entry of docs) {
        const buf = await readFile(path.join(SYNTHETIC_DIR, entry.file));
        manifestShas.add(createHash('sha256').update(buf).digest('hex'));
      }
      const existingManifestDocs = await Document.find({
        $or: [{ sha256: { $in: [...manifestShas] } }, { title: { $in: [...manifestTitles] } }],
      }).lean();

      for (const existing of existingManifestDocs) {
        await documentService.deleteDocument(existing.docId, { actorId: ACTOR_ID });
      }
      process.stdout.write(
        `Reset: deleted ${existingManifestDocs.length} existing manifest document(s) from Qdrant and MongoDB.\n`
      );
    }

    // Ingest every manifest document through the existing admin ingestion service
    for (const entry of docs) {
      const fullPath = path.join(SYNTHETIC_DIR, entry.file);
      const buffer = await readFile(fullPath);
      const filename = path.basename(entry.file);

      try {
        const doc = await documentService.uploadDocument({
          file: {
            buffer,
            originalname: filename,
            mimetype: 'application/octet-stream',
            size: buffer.length,
          },
          fields: {
            department: entry.department,
            classification: entry.classification_level,
            title: entry.title,
          },
          actorId: ACTOR_ID,
        });
        rows.push({
          file: entry.file,
          department: entry.department,
          classification: String(entry.classification_level),
          chunks: String(doc.chunkCount),
          status: doc.status,
        });
      } catch (err) {
        if (err instanceof DocumentServiceError && err.code === 'DUPLICATE_DOCUMENT') {
          const sha256 = createHash('sha256').update(buffer).digest('hex');
          const existing = await Document.findOne({ sha256 }).lean();
          rows.push({
            file: entry.file,
            department: entry.department,
            classification: String(entry.classification_level),
            chunks: String(existing?.chunkCount ?? 0),
            status: 'skipped (ready)',
          });
        } else {
          failedCount += 1;
          rows.push({
            file: entry.file,
            department: entry.department,
            classification: String(entry.classification_level),
            chunks: '0',
            status: `failed (${err.code || 'ERROR'})`,
          });
        }
      }
    }

    // Print summary table
    const wFile = Math.max(12, ...rows.map((r) => r.file.length)) + 2;
    const wDept = 13;
    const wCls = 16;
    const wChunks = 8;
    process.stdout.write('\n=== Ingestion Summary ===\n');
    process.stdout.write(
      `${'File'.padEnd(wFile)} | ${'Department'.padEnd(wDept)} | ${'Classification'.padEnd(wCls)} | ${'Chunks'.padEnd(wChunks)} | Status\n`
    );
    process.stdout.write(
      `${'-'.repeat(wFile)}-+-${'-'.repeat(wDept)}-+-${'-'.repeat(wCls)}-+-${'-'.repeat(wChunks)}-+-----------------\n`
    );
    for (const r of rows) {
      process.stdout.write(
        `${r.file.padEnd(wFile)} | ${r.department.padEnd(wDept)} | ${r.classification.padEnd(wCls)} | ${r.chunks.padEnd(wChunks)} | ${r.status}\n`
      );
    }

    const readyCount = rows.filter((r) => r.status === 'ready').length;
    const skippedCount = rows.filter((r) => r.status.startsWith('skipped')).length;
    const totalChunks = rows.reduce((acc, r) => acc + Number(r.chunks || 0), 0);
    process.stdout.write(
      `\nTotals: ${rows.length} documents (${readyCount} ready, ${skippedCount} skipped, ${failedCount} failed), ${totalChunks} total chunks.\n`
    );
  } finally {
    await disconnectMongo();
  }

  if (failedCount > 0) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runIngestCli(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`Ingest failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
