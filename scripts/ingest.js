/**
 * Thin root entry that delegates to backend/scripts/ingest.js.
 */
import { runIngestCli } from '../backend/scripts/ingest.js';

runIngestCli(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`Ingest failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
