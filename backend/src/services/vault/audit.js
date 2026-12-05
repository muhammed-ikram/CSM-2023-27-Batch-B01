import { AuditLog } from '../../models/auditLog.js';

/**
 * Append one audit entry. Callers must never put plaintext vault values in `meta`.
 * @param {{ actorId: string, action: string, sessionId?: string | null, traceId?: string | null, meta?: Record<string, unknown> }} entry
 */
export async function createAuditEntry({
  actorId,
  action,
  sessionId = null,
  traceId = null,
  meta = {},
}) {
  const doc = await AuditLog.create({ actorId, action, sessionId, traceId, meta });
  return doc.toObject();
}

/**
 * Read audit entries (oldest first).
 * @param {Record<string, unknown>} [filter]
 * @param {{ limit?: number }} [options]
 */
export async function findAuditEntries(filter = {}, { limit = 100 } = {}) {
  return AuditLog.find(filter).sort({ at: 1, _id: 1 }).limit(limit).lean();
}
