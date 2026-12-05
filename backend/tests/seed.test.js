import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { loadEnv } from '../src/config/env.js';
import { Policy } from '../src/models/policy.js';
import { User } from '../src/models/user.js';
import { SeedError, seedDatabase } from '../src/services/seed/seedService.js';

const silent = pino({ level: 'silent' });
let db;

beforeAll(async () => {
  db = await startMemoryDb(['User', 'Policy']);
}, 120000);

afterAll(async () => db?.stop());
beforeEach(async () => db.clear());

describe('seedDatabase', () => {
  it('is idempotent across repeated runs and seeds exact roles and departments', async () => {
    const env = loadEnv({ NODE_ENV: 'test', BCRYPT_ROUNDS: '4', LOG_LEVEL: 'silent' });

    const r1 = await seedDatabase({ env, logger: silent });
    expect(r1).toEqual({
      policyAction: 'created',
      policyVersion: 1,
      usersCreated: 7,
      usersExisting: 0,
      totalUsers: 7,
    });

    // Mutate policy version to verify second run does not overwrite existing policy
    await Policy.updateOne({ key: 'active' }, { $set: { version: 3 } });

    const r2 = await seedDatabase({ env, logger: silent });
    expect(r2).toEqual({
      policyAction: 'unchanged',
      policyVersion: 3,
      usersCreated: 0,
      usersExisting: 7,
      totalUsers: 7,
    });

    const users = await User.find({}).lean();
    expect(users).toHaveLength(7);
    const byEmail = Object.fromEntries(users.map((u) => [u.email, { role: u.role, department: u.department }]));
    expect(byEmail).toEqual({
      'intern.eng@nimbus.example': { role: 'intern', department: 'Engineering' },
      'employee.eng@nimbus.example': { role: 'employee', department: 'Engineering' },
      'manager.eng@nimbus.example': { role: 'manager', department: 'Engineering' },
      'employee.hr@nimbus.example': { role: 'employee', department: 'HR' },
      'manager.hr@nimbus.example': { role: 'manager', department: 'HR' },
      'manager.fin@nimbus.example': { role: 'manager', department: 'Finance' },
      'admin@nimbus.example': { role: 'admin', department: 'all' },
    });

    // --reset-policy restores defaults and increments version
    const r3 = await seedDatabase({ env, resetPolicy: true, logger: silent });
    expect(r3.policyAction).toBe('reset');
    expect(r3.policyVersion).toBe(4);
  });

  it('refuses to seed in production unless ALLOW_SEED=true and SEED_PASSWORD >= 12 chars', async () => {
    const prodBase = {
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://sentinel.vercel.app',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.com/db',
      JWT_SECRET: 'a'.repeat(32),
      VAULT_MASTER_KEY: 'b'.repeat(44),
      BCRYPT_ROUNDS: '4',
      LOG_LEVEL: 'silent',
    };

    // Missing ALLOW_SEED
    await expect(
      seedDatabase({ env: loadEnv({ ...prodBase, SEED_PASSWORD: 'LongEnoughPassword#2026' }), logger: silent })
    ).rejects.toThrow(SeedError);

    // ALLOW_SEED=true but short SEED_PASSWORD
    await expect(
      seedDatabase({ env: loadEnv({ ...prodBase, ALLOW_SEED: 'true', SEED_PASSWORD: 'short' }), logger: silent })
    ).rejects.toThrow(SeedError);

    // Both satisfied -> succeeds
    const ok = await seedDatabase({
      env: loadEnv({ ...prodBase, ALLOW_SEED: 'true', SEED_PASSWORD: 'LongEnoughPassword#2026' }),
      logger: silent,
    });
    expect(ok.usersCreated).toBe(7);
  });
});
