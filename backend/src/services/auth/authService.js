import { createHash } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { getEnv } from '../../config/env.js';
import { logger as defaultLogger } from '../../config/logger.js';
import { User } from '../../models/user.js';
import { createAuditEntry } from '../vault/audit.js';

export class AuthError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [statusCode]
   */
  constructor(code, message, statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const dummyHashesByRounds = new Map();

/**
 * Lazily generate and cache a dummy bcrypt hash for a given cost factor
 * so unknown-email login attempts perform a real bcrypt comparison.
 * @param {number} rounds
 * @returns {Promise<string>}
 */
async function getDummyHash(rounds) {
  let hash = dummyHashesByRounds.get(rounds);
  if (!hash) {
    hash = await bcrypt.hash('sentinel-dummy-password-for-timing-equalization', rounds);
    dummyHashesByRounds.set(rounds, hash);
  }
  return hash;
}

/**
 * Return a short non-reversible SHA-256 hex prefix of the normalized email for failed-login audits.
 * @param {string} email
 * @returns {string}
 */
export function hashEmailForAudit(email) {
  return createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest('hex').slice(0, 16);
}

/**
 * Hash a plaintext password with bcrypt using the configured cost factor.
 * @param {string} password
 * @param {number} [rounds]
 */
export function hashPassword(password, rounds = getEnv().BCRYPT_ROUNDS) {
  return bcrypt.hash(password, rounds);
}

/**
 * Verify a plaintext password against a stored bcrypt hash.
 * @param {string} password
 * @param {string} hash
 */
export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/**
 * Return the safe public projection of a user document (never includes passwordHash).
 * @param {Record<string, any>} doc
 */
export function toPublicUser(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    role: doc.role,
    department: doc.department,
  };
}

/**
 * Ensure JWT_SECRET is configured before signing or verifying tokens.
 * @param {ReturnType<typeof getEnv>} env
 */
function requireJwtSecret(env) {
  if (!env.JWT_SECRET || env.JWT_SECRET.trim() === '') {
    throw new AuthError('JWT_NOT_CONFIGURED', 'JWT_SECRET is not configured', 500);
  }
  return env.JWT_SECRET;
}

/**
 * Sign an HS256 JWT containing only standard claims (sub, iat, exp).
 * @param {{ id: string }} user
 * @param {ReturnType<typeof getEnv>} [env]
 */
export function signAccessToken(user, env = getEnv()) {
  const secret = requireJwtSecret(env);
  return jwt.sign({}, secret, {
    algorithm: 'HS256',
    subject: String(user.id),
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

/**
 * Verify an HS256 JWT (strictly rejecting other algorithms including "none").
 * @param {string} token
 * @param {ReturnType<typeof getEnv>} [env]
 */
export function verifyAccessToken(token, env = getEnv()) {
  const secret = requireJwtSecret(env);
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
    });
    if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string' || !payload.sub) {
      throw new AuthError('INVALID_TOKEN', 'Invalid authentication token', 401);
    }
    return payload;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    throw new AuthError('INVALID_TOKEN', 'Invalid or expired authentication token', 401);
  }
}

/**
 * Authenticate a user by email and password.
 * Unknown email, wrong password, and inactive user all return the identical 401 error.
 * @param {{ email: string, password: string, env?: ReturnType<typeof getEnv>, audit?: typeof createAuditEntry, logger?: import('pino').Logger }} params
 */
export async function loginUser({
  email,
  password,
  env = getEnv(),
  audit = createAuditEntry,
  logger = defaultLogger,
}) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash').lean();

  const hashToCompare = user?.passwordHash || (await getDummyHash(env.BCRYPT_ROUNDS));
  const passwordValid = await verifyPassword(password, hashToCompare);

  if (!user || !user.active || !passwordValid) {
    const emailHash = hashEmailForAudit(normalizedEmail);
    await audit({
      actorId: 'anonymous',
      action: 'auth.login_failed',
      meta: { emailHash },
    });
    logger.info({ event: 'auth.login_failed', emailHash }, 'Login failed');
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password', 401);
  }

  const publicUser = toPublicUser(user);
  const token = signAccessToken(publicUser, env);

  await audit({
    actorId: publicUser.id,
    action: 'auth.login',
    meta: { role: publicUser.role },
  });
  logger.info(
    { event: 'auth.login', userId: publicUser.id, role: publicUser.role },
    'User logged in'
  );

  return { token, user: publicUser };
}
