import { getEnv } from '../../config/env.js';
import { logger as defaultLogger } from '../../config/logger.js';
import { buildDefaultPolicy } from '../../config/policyDefaults.js';
import { Policy } from '../../models/policy.js';
import { User } from '../../models/user.js';
import { hashPassword } from '../auth/authService.js';
import { invalidatePolicyCache } from '../policy/index.js';

export const DEV_DEFAULT_SEED_PASSWORD = 'SentinelDemo#2026';

export const SEED_USERS = Object.freeze([
  Object.freeze({
    name: 'Aarav Nair (Eng Intern)',
    email: 'intern.eng@nimbus.example',
    role: 'intern',
    department: 'Engineering',
  }),
  Object.freeze({
    name: 'Priya Sharma (Eng Employee)',
    email: 'employee.eng@nimbus.example',
    role: 'employee',
    department: 'Engineering',
  }),
  Object.freeze({
    name: 'Rohan Kulkarni (Eng Manager)',
    email: 'manager.eng@nimbus.example',
    role: 'manager',
    department: 'Engineering',
  }),
  Object.freeze({
    name: 'Neha Verma (HR Employee)',
    email: 'employee.hr@nimbus.example',
    role: 'employee',
    department: 'HR',
  }),
  Object.freeze({
    name: 'Kavita Rao (HR Manager)',
    email: 'manager.hr@nimbus.example',
    role: 'manager',
    department: 'HR',
  }),
  Object.freeze({
    name: 'Vikram Mehta (Finance Manager)',
    email: 'manager.fin@nimbus.example',
    role: 'manager',
    department: 'Finance',
  }),
  Object.freeze({
    name: 'Ananya Iyer (Admin)',
    email: 'admin@nimbus.example',
    role: 'admin',
    department: 'all',
  }),
]);

export class SeedError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'SeedError';
    this.code = code;
  }
}

/**
 * Resolve and validate the seed password according to environment safety rules.
 * In production, refuses unless ALLOW_SEED=true and SEED_PASSWORD has at least 12 characters.
 * @param {ReturnType<typeof getEnv>} env
 */
export function resolveSeedPassword(env) {
  const configured = (env.SEED_PASSWORD || '').trim();
  if (env.isProduction) {
    if (!env.ALLOW_SEED) {
      throw new SeedError(
        'SEED_FORBIDDEN_IN_PRODUCTION',
        'Refusing to seed in production unless ALLOW_SEED=true is set.'
      );
    }
    if (configured.length < 12) {
      throw new SeedError(
        'SEED_PASSWORD_REQUIRED',
        'Refusing to seed in production unless SEED_PASSWORD is set and at least 12 characters long.'
      );
    }
    return configured;
  }
  return configured.length > 0 ? configured : DEV_DEFAULT_SEED_PASSWORD;
}

/**
 * Idempotently seed the active policy and the 7 demo users.
 * Running twice creates no duplicates and leaves an existing policy untouched unless resetPolicy is true.
 * @param {{ env?: ReturnType<typeof getEnv>, resetPolicy?: boolean, logger?: import('pino').Logger }} [options]
 */
export async function seedDatabase(options = {}) {
  const env = options.env || getEnv();
  const resetPolicy = Boolean(options.resetPolicy);
  const logger = options.logger || defaultLogger;

  const password = resolveSeedPassword(env);

  let policyAction = 'unchanged';
  const existingPolicy = await Policy.findOne({ key: 'active' }).lean();
  let policyVersion = existingPolicy?.version ?? 1;

  if (!existingPolicy) {
    const defaultPolicy = buildDefaultPolicy('seed');
    await Policy.create(defaultPolicy);
    policyAction = 'created';
    policyVersion = defaultPolicy.version;
    invalidatePolicyCache();
  } else if (resetPolicy) {
    const defaultPolicy = buildDefaultPolicy('seed');
    const { key: _key, version: _ver, ...editableAndMeta } = defaultPolicy;
    void _key;
    void _ver;
    const updated = await Policy.findOneAndUpdate(
      { key: 'active' },
      {
        $set: editableAndMeta,
        $inc: { version: 1 },
      },
      { returnDocument: 'after', lean: true }
    );
    policyAction = 'reset';
    policyVersion = updated.version;
    invalidatePolicyCache();
  }

  let usersCreated = 0;
  let usersExisting = 0;

  for (const spec of SEED_USERS) {
    const email = spec.email.toLowerCase();
    const existingUser = await User.findOne({ email }).lean();
    if (existingUser) {
      usersExisting += 1;
      continue;
    }
    const passwordHash = await hashPassword(password, env.BCRYPT_ROUNDS);
    await User.create({
      name: spec.name,
      email,
      passwordHash,
      role: spec.role,
      department: spec.department,
      active: true,
    });
    usersCreated += 1;
  }

  logger.info(
    {
      event: 'seed.complete',
      policyAction,
      policyVersion,
      usersCreated,
      usersExisting,
      totalUsers: usersCreated + usersExisting,
    },
    'Database seed complete'
  );

  return {
    policyAction,
    policyVersion,
    usersCreated,
    usersExisting,
    totalUsers: usersCreated + usersExisting,
  };
}
