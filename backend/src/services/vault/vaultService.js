import { randomUUID } from 'node:crypto';
import { Session } from '../../models/session.js';
import { VAULT_ORIGINS, VaultEntry } from '../../models/vaultEntry.js';
import { isValidEntityType } from '../../config/entityTypes.js';
import { formatPlaceholder } from '../masking/placeholder.js';
import { MaskingInputError, VaultError } from './errors.js';

const MAX_ALLOCATION_ATTEMPTS = 5;
const DUPLICATE_KEY = 11000;

/**
 * @param {unknown} err
 */
function isDuplicateKey(err) {
  return typeof err === 'object' && err !== null && err.code === DUPLICATE_KEY;
}

/**
 * @param {unknown} sessionId
 */
export function assertSessionId(sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 128) {
    throw new MaskingInputError('sessionId must be a non-empty string of at most 128 characters');
  }
  if (sessionId.includes('\u0000')) {
    throw new MaskingInputError('sessionId must not contain NUL characters');
  }
}

/**
 * Vault persistence: atomic placeholder allocation, encrypted storage, and decryption.
 * @param {{ crypto: ReturnType<typeof import('./crypto.js').createVaultCrypto>, ttlHours: number, logger: import('pino').Logger, now?: () => Date }} deps
 */
export function createVaultService({ crypto, ttlHours, logger, now = () => new Date() }) {
  const ttlMs = ttlHours * 3600 * 1000;

  /**
   * Atomically increment the per-type counter (creating the session if needed) and push the
   * session expiry forward so it never expires before its entries.
   * @returns {Promise<number>}
   */
  async function allocateNumber(sessionId, type) {
    const at = now();
    const update = {
      $inc: { [`counters.${type}`]: 1 },
      $max: { expiresAt: new Date(at.getTime() + ttlMs) },
      $setOnInsert: { createdAt: at, userId: null },
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const session = await Session.findOneAndUpdate({ sessionId }, update, {
          upsert: true,
          returnDocument: 'after',
          lean: true,
        });
        return session.counters[type];
      } catch (err) {
        // Two first-time callers can race on the session upsert; the loser retries once.
        if (!isDuplicateKey(err) || attempt === 1) throw err;
      }
    }
    throw new VaultError('VAULT_ALLOCATION_FAILED', 'Could not allocate a placeholder number');
  }

  /** Best effort: give a number back only if nobody has advanced the counter since (reduces gaps; cannot guarantee none). */
  async function releaseNumber(sessionId, type, n) {
    await Session.updateOne(
      { sessionId, [`counters.${type}`]: n },
      { $inc: { [`counters.${type}`]: -1 } }
    );
  }

  /** @returns {Promise<object | null>} */
  function findLiveByHmac(sessionId, type, valueHmac) {
    return VaultEntry.findOne({ sessionId, type, valueHmac, expiresAt: { $gt: now() } }).lean();
  }

  return {
    /**
     * Create a session record up front (optional: masking also creates one lazily).
     * @param {{ sessionId?: string, userId?: string | null }} [options]
     */
    async createSession({ sessionId = randomUUID(), userId = null } = {}) {
      assertSessionId(sessionId);
      const at = now();
      await Session.create({
        sessionId,
        userId,
        createdAt: at,
        expiresAt: new Date(at.getTime() + ttlMs),
      });
      return { sessionId };
    },

    /**
     * Resolve an existing session owned by `userId` (404 if missing or owned by someone else),
     * or create a brand new session owned by `userId` if `sessionId` is omitted.
     * @param {{ sessionId?: string | null, userId: string }} params
     * @returns {Promise<{ sessionId: string, created: boolean }>}
     */
    async resolveOrCreateSession({ sessionId, userId }) {
      if (typeof userId !== 'string' || userId.trim() === '') {
        throw new VaultError('INVALID_USER', 'userId is required for session resolution');
      }
      if (!sessionId) {
        const createdId = randomUUID();
        const at = now();
        await Session.create({
          sessionId: createdId,
          userId,
          createdAt: at,
          expiresAt: new Date(at.getTime() + ttlMs),
        });
        return { sessionId: createdId, created: true };
      }

      assertSessionId(sessionId);
      const existing = await Session.findOne({ sessionId }).lean();
      if (!existing || existing.userId !== userId) {
        const err = new VaultError('SESSION_NOT_FOUND', 'Session not found');
        err.statusCode = 404;
        throw err;
      }
      return { sessionId, created: false };
    },

    /**
     * Read-only lookup by HMAC in the session vault. Never inserts or allocates.
     * @param {{ sessionId: string, type: string, value: string }} input
     * @returns {Promise<string | null>} existing placeholder or null
     */
    async findExistingPlaceholder({ sessionId, type, value }) {
      assertSessionId(sessionId);
      if (!isValidEntityType(type)) return null;
      if (typeof value !== 'string' || value.trim() === '') return null;
      const valueHmac = crypto.hmac(type, value);
      const existing = await findLiveByHmac(sessionId, type, valueHmac);
      return existing ? existing.placeholder : null;
    },

    /**
     * Return the existing placeholder for this normalized value or create one.
     * Safe under concurrency: unique indexes decide the winner, losers re-read it.
     * When an existing value is masked again with a new origin, that origin is added with $addToSet.
     * @param {{ sessionId: string, type: string, value: string, origin: string }} input
     * @returns {Promise<{ placeholder: string, type: string, origin: string, origins: string[], created: boolean }>}
     */
    async getOrCreatePlaceholder({ sessionId, type, value, origin }) {
      assertSessionId(sessionId);
      if (!isValidEntityType(type)) throw new MaskingInputError('Invalid entity type');
      if (!VAULT_ORIGINS.includes(origin)) throw new MaskingInputError('Invalid origin');
      if (typeof value !== 'string' || value.trim() === '') {
        throw new MaskingInputError('Entity value must be a non-empty string');
      }

      const valueHmac = crypto.hmac(type, value);
      const existing = await findLiveByHmac(sessionId, type, valueHmac);
      if (existing) {
        let origins = Array.isArray(existing.origins) ? existing.origins : [];
        if (!origins.includes(origin)) {
          await VaultEntry.updateOne({ _id: existing._id }, { $addToSet: { origins: origin } });
          origins = [...origins, origin];
        }
        return {
          placeholder: existing.placeholder,
          type,
          origin: origins[0] ?? origin,
          origins,
          created: false,
        };
      }
      // An expired entry may still be waiting for the TTL sweeper and would block the unique index.
      await VaultEntry.deleteMany({ sessionId, type, valueHmac, expiresAt: { $lte: now() } });

      for (let attempt = 0; attempt < MAX_ALLOCATION_ATTEMPTS; attempt += 1) {
        const n = await allocateNumber(sessionId, type);
        const placeholder = formatPlaceholder(type, n);
        const createdAt = now();
        try {
          await VaultEntry.create({
            sessionId,
            placeholder,
            type,
            valueEncrypted: crypto.encrypt({ sessionId, placeholder, plaintext: value }),
            valueHmac,
            origins: [origin],
            createdAt,
            expiresAt: new Date(createdAt.getTime() + ttlMs),
          });
          return { placeholder, type, origin, origins: [origin], created: true };
        } catch (err) {
          if (!isDuplicateKey(err)) throw err;
          const winner = await findLiveByHmac(sessionId, type, valueHmac);
          if (winner) {
            await releaseNumber(sessionId, type, n);
            let origins = Array.isArray(winner.origins) ? winner.origins : [];
            if (!origins.includes(origin)) {
              await VaultEntry.updateOne({ _id: winner._id }, { $addToSet: { origins: origin } });
              origins = [...origins, origin];
            }
            logger.debug(
              { sessionId, type },
              'vault duplicate-key race resolved by re-reading winner'
            );
            return {
              placeholder: winner.placeholder,
              type,
              origin: origins[0] ?? origin,
              origins,
              created: false,
            };
          }
          logger.warn({ sessionId, type, attempt }, 'vault placeholder collision; retrying');
        }
      }
      throw new VaultError('VAULT_ALLOCATION_FAILED', 'Could not allocate a placeholder number');
    },

    /**
     * Look up live (unexpired) entries of ONE session by placeholder.
     * @param {string} sessionId
     * @param {string[]} placeholders
     * @returns {Promise<Map<string, object>>}
     */
    async findEntries(sessionId, placeholders) {
      assertSessionId(sessionId);
      if (placeholders.length === 0) return new Map();
      const docs = await VaultEntry.find({
        sessionId,
        placeholder: { $in: placeholders },
        expiresAt: { $gt: now() },
      }).lean();
      return new Map(docs.map((d) => [d.placeholder, d]));
    },

    /**
     * Decrypt one entry's value. Only call for placeholders that are actually revealed.
     * @param {{ sessionId: string, placeholder: string, valueEncrypted: { iv: string, tag: string, ciphertext: string } }} entry
     */
    decryptEntry(entry) {
      return crypto.decrypt({
        sessionId: entry.sessionId,
        placeholder: entry.placeholder,
        valueEncrypted: entry.valueEncrypted,
      });
    },
  };
}
