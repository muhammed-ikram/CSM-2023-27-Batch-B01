/**
 * Thin root entry that delegates to backend/scripts/seed.js.
 */
import { runSeedCli } from '../backend/scripts/seed.js';

runSeedCli(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
