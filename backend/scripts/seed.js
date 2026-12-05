/**
 * CLI entry for database seeding (uses MONGODB_URI from backend/.env).
 * Usage:
 *   npm.cmd --prefix backend run seed
 *   npm.cmd --prefix backend run seed -- --reset-policy
 */
import { getEnv } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { connectMongo, disconnectMongo } from '../src/services/db.js';
import { seedDatabase } from '../src/services/seed/seedService.js';

export async function runSeedCli(argv = process.argv.slice(2)) {
  const resetPolicy = argv.includes('--reset-policy');
  const env = getEnv();

  try {
    await connectMongo();
    const result = await seedDatabase({ env, resetPolicy, logger });
    process.stdout.write(
      `Seed complete: policy ${result.policyAction} (v${result.policyVersion}), ` +
        `users created=${result.usersCreated}, existing=${result.usersExisting} (total=${result.totalUsers}).\n`
    );
  } finally {
    await disconnectMongo();
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isMain) {
  runSeedCli().catch((err) => {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Seed failed');
    process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
