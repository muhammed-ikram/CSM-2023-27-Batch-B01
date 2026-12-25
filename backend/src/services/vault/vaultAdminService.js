import mongoose from 'mongoose';
import { Session } from '../../models/session.js';
import { User } from '../../models/user.js';
import { VaultEntry } from '../../models/vaultEntry.js';
import { createAuditEntry as defaultAudit } from './audit.js';
import { initVault } from './index.js';

/**
 * List active vault sessions (sessions with at least one unexpired VaultEntry),
 * sorted newest first with cursor pagination.
 * Never returns plaintext or encrypted vault values.
 * @param {{ limit?: number, cursor?: string }} [params]
 */
export async function listVaultSessions({ limit = 50, cursor } = {}) {
  const now = new Date();
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  const grouped = await VaultEntry.aggregate([
    { $match: { expiresAt: { $gt: now } } },
    {
      $group: {
        _id: '$sessionId',
        entryCount: { $sum: 1 },
        types: { $push: '$type' },
        createdAt: { $min: '$createdAt' },
        expiresAt: { $max: '$expiresAt' },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
  ]);

  let filtered = grouped;
  if (cursor) {
    const idx = grouped.findIndex((g) => g._id === cursor);
    if (idx >= 0) {
      filtered = grouped.slice(idx + 1);
    }
  }

  const hasMore = filtered.length > safeLimit;
  const page = hasMore ? filtered.slice(0, safeLimit) : filtered;
  const nextCursor = hasMore ? page[page.length - 1]._id : null;

  const sessionIds = page.map((p) => p._id);
  const sessions =
    sessionIds.length > 0
      ? await Session.find({ sessionId: { $in: sessionIds } })
          .select({ sessionId: 1, userId: 1, createdAt: 1, expiresAt: 1 })
          .lean()
      : [];
  const sessionMap = new Map(sessions.map((s) => [s.sessionId, s]));

  const ownerIds = Array.from(
    new Set(
      sessions
        .map((s) => s.userId)
        .filter((id) => typeof id === 'string' && mongoose.isValidObjectId(id))
    )
  );
  const users =
    ownerIds.length > 0
      ? await User.find({ _id: { $in: ownerIds } })
          .select({ name: 1, email: 1, role: 1 })
          .lean()
      : [];
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const items = page.map((row) => {
    const sess = sessionMap.get(row._id);
    const owner = sess?.userId ? userMap.get(sess.userId) : null;
    const countsByType = {};
    for (const t of row.types || []) {
      countsByType[t] = (countsByType[t] || 0) + 1;
    }
    const expiresAt = row.expiresAt || sess?.expiresAt || now;
    const remainingMs = Math.max(0, new Date(expiresAt).getTime() - now.getTime());

    return {
      sessionId: row._id,
      ownerId: sess?.userId ?? null,
      ownerName: owner?.name ?? (sess?.userId || 'Unknown'),
      entryCount: row.entryCount,
      countsByType,
      createdAt: sess?.createdAt || row.createdAt,
      expiresAt,
      remainingMs,
    };
  });

  return { items, nextCursor };
}

/**
 * List metadata-only vault entries for a single session.
 * NEVER returns value, valueEncrypted, or valueHmac.
 * @param {string} sessionId
 */
export async function listVaultSessionEntries(sessionId) {
  const now = new Date();
  const docs = await VaultEntry.find({
    sessionId,
    expiresAt: { $gt: now },
  })
    .select({
      _id: 0,
      placeholder: 1,
      type: 1,
      origins: 1,
      createdAt: 1,
      expiresAt: 1,
    })
    .sort({ createdAt: 1, placeholder: 1 })
    .lean();

  return docs.map((d) => ({
    placeholder: d.placeholder,
    type: d.type,
    origins: Array.isArray(d.origins) ? d.origins : [],
    createdAt: d.createdAt,
    expiresAt: d.expiresAt,
  }));
}

/**
 * Decrypt all live vault entries for a session (Admin Demo mode only).
 * Writes a `vault.reveal` audit entry listing placeholders only BEFORE returning values (fail-closed).
 * @param {{
 *   sessionId: string,
 *   actorId: string,
 *   vaultStack?: ReturnType<typeof initVault>,
 *   audit?: typeof defaultAudit,
 * }} params
 */
export async function revealVaultSessionEntries({
  sessionId,
  actorId,
  vaultStack,
  audit = defaultAudit,
}) {
  const now = new Date();
  const stack = vaultStack || initVault();

  const docs = await VaultEntry.find({
    sessionId,
    expiresAt: { $gt: now },
  })
    .sort({ createdAt: 1, placeholder: 1 })
    .lean();

  const revealed = docs.map((entry) => ({
    placeholder: entry.placeholder,
    value: stack.vault.decryptEntry(entry),
  }));

  await audit({
    actorId: String(actorId),
    action: 'vault.reveal',
    sessionId,
    meta: {
      placeholders: revealed.map((r) => r.placeholder),
      count: revealed.length,
    },
  });

  return revealed;
}

/**
 * Purge all vault entries belonging to a single session.
 * Traces keep their placeholders (they just can no longer be revealed).
 * Writes a `vault.purge` audit entry with the count.
 * @param {{ sessionId: string, actorId: string, audit?: typeof defaultAudit }} params
 */
export async function purgeVaultSession({ sessionId, actorId, audit = defaultAudit }) {
  const res = await VaultEntry.deleteMany({ sessionId });
  const purgedCount = res.deletedCount ?? 0;

  await audit({
    actorId: String(actorId),
    action: 'vault.purge',
    sessionId,
    meta: {
      purgedCount,
    },
  });

  return { purged: true, sessionId, purgedCount };
}
