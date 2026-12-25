import mongoose from 'mongoose';
import { z } from 'zod';
import { ROLES } from '../../config/policyDefaults.js';
import { AuditLog } from '../../models/auditLog.js';
import { Trace } from '../../models/trace.js';
import { User } from '../../models/user.js';

const SAFE_META_KEYS = new Set([
  'tier',
  'model',
  'entityCount',
  'blockedChunkCount',
  'outcome',
  'source',
  'version',
  'changedPaths',
  'docId',
  'title',
  'department',
  'classification_level',
  'chunkCount',
  'placeholders',
  'purgedCount',
  'rowCount',
  'format',
  'filters',
  'targetUserId',
  'ownTrace',
  'runId',
  'mode',
  'askerId',
  'passed',
  'failed',
  'leaks',
  'warnings',
  'outgoingViolations',
  'emailHash',
  'reason',
  'count',
  'revealedCount',
  'maskedCount',
  'redactedCount',
]);

const optionalBool = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === '') return undefined;
    if (typeof val === 'boolean') return val;
    const norm = val.trim().toLowerCase();
    if (norm === 'true' || norm === '1') return true;
    if (norm === 'false' || norm === '0') return false;
    return val;
  })
  .refine((v) => v === undefined || typeof v === 'boolean', {
    message: 'Must be true or false.',
  });

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((val) => {
    if (!val) return undefined;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? 'INVALID_DATE' : d;
  })
  .refine((v) => v !== 'INVALID_DATE', {
    message: 'Must be a valid ISO date string.',
  });

export const auditFilterSchema = z.object({
  from: optionalDate,
  to: optionalDate,
  actor: z.string().trim().min(1).max(128).optional().or(z.literal('')).transform((v) => v || undefined),
  role: z.enum(ROLES).optional().or(z.literal('')).transform((v) => v || undefined),
  action: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((val) => {
      if (!val) return undefined;
      const parts = (Array.isArray(val) ? val : val.split(','))
        .map((s) => s.trim())
        .filter(Boolean);
      return parts.length > 0 ? parts : undefined;
    }),
  model: z.string().trim().max(128).optional().transform((v) => v || undefined),
  tier: z.enum(['small', 'medium', 'large']).optional().or(z.literal('')).transform((v) => v || undefined),
  hadSensitive: optionalBool,
  hadBlocked: optionalBool,
  outcome: z.enum(['ok', 'error', 'aborted']).optional().or(z.literal('')).transform((v) => v || undefined),
  source: z.enum(['chat', 'compare', 'redteam']).optional().or(z.literal('')).transform((v) => v || undefined),
  sessionId: z.string().trim().max(128).optional().transform((v) => v || undefined),
  traceId: z.string().trim().max(128).optional().transform((v) => v || undefined),
  cursor: z.string().trim().max(200).optional().transform((v) => v || undefined),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const auditSummaryQuerySchema = z.object({
  from: optionalDate,
  to: optionalDate,
});

export const auditExportQuerySchema = auditFilterSchema.extend({
  format: z.enum(['csv', 'json']).default('csv'),
});

/**
 * Sanitize audit meta to strictly allowlisted safe keys so no raw text or vault values ever leak.
 * @param {unknown} rawMeta
 */
export function sanitizeAuditMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    return {};
  }
  const clean = {};
  for (const [key, val] of Object.entries(rawMeta)) {
    if (!SAFE_META_KEYS.has(key)) continue;
    clean[key] = val;
  }
  return clean;
}

/**
 * Encode a compound cursor (at timestamp + ObjectId) for stable newest-first pagination.
 * @param {Date} at
 * @param {unknown} id
 */
export function encodeAuditCursor(at, id) {
  const iso = new Date(at).toISOString();
  return Buffer.from(`${iso}|${String(id)}`, 'utf8').toString('base64url');
}

/**
 * Decode a compound audit cursor. Returns null if invalid.
 * @param {string} cursor
 * @returns {{ at: Date, id: mongoose.Types.ObjectId } | null}
 */
export function decodeAuditCursor(cursor) {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const sep = raw.lastIndexOf('|');
    if (sep <= 0) return null;
    const iso = raw.slice(0, sep);
    const idStr = raw.slice(sep + 1);
    const at = new Date(iso);
    if (Number.isNaN(at.getTime()) || !mongoose.isValidObjectId(idStr)) return null;
    return { at, id: new mongoose.Types.ObjectId(idStr) };
  } catch {
    return null;
  }
}

/**
 * Escape a CSV cell value and neutralize spreadsheet formula injection (=, +, -, @, \t, \r).
 * @param {unknown} value
 * @returns {string}
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize audit items to RFC-4180 CSV with formula-injection protection.
 * @param {Array<Record<string, any>>} items
 * @returns {string}
 */
export function serializeAuditCsv(items) {
  const headers = [
    'id',
    'at',
    'action',
    'actorId',
    'actorName',
    'actorRole',
    'sessionId',
    'traceId',
    'tier',
    'model',
    'selfHosted',
    'tokensIn',
    'tokensOut',
    'cost',
    'entityCount',
    'blockedChunkCount',
    'outcome',
    'source',
  ];
  const lines = [headers.join(',')];
  for (const item of items) {
    const row = [
      item.id,
      item.at ? new Date(item.at).toISOString() : '',
      item.action,
      item.actor?.id ?? '',
      item.actor?.name ?? '',
      item.actor?.role ?? '',
      item.sessionId ?? '',
      item.traceId ?? '',
      item.summary?.tier ?? '',
      item.summary?.model ?? '',
      item.summary?.selfHosted ?? '',
      item.summary?.tokensIn ?? '',
      item.summary?.tokensOut ?? '',
      item.summary?.cost ?? '',
      item.summary?.entityCount ?? '',
      item.summary?.blockedChunkCount ?? '',
      item.summary?.outcome ?? '',
      item.summary?.source ?? '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * Build MongoDB query for AuditLog from validated filters.
 */
async function buildAuditMongoFilter(filters) {
  const andClauses = [];

  if (filters.from || filters.to) {
    const atRange = {};
    if (filters.from) atRange.$gte = filters.from;
    if (filters.to) atRange.$lte = filters.to;
    andClauses.push({ at: atRange });
  }

  if (filters.action) {
    andClauses.push({ action: { $in: filters.action } });
  }

  if (filters.sessionId) {
    andClauses.push({ sessionId: filters.sessionId });
  }

  if (filters.traceId) {
    andClauses.push({ traceId: filters.traceId });
  }

  // Actor & role filtering
  if (filters.role) {
    const roleUsers = await User.find({ role: filters.role }).select({ _id: 1 }).lean();
    const roleIds = roleUsers.map((u) => String(u._id));
    if (filters.actor) {
      if (!roleIds.includes(filters.actor)) {
        return { empty: true };
      }
      andClauses.push({ actorId: filters.actor });
    } else {
      if (roleIds.length === 0) return { empty: true };
      andClauses.push({ actorId: { $in: roleIds } });
    }
  } else if (filters.actor) {
    andClauses.push({ actorId: filters.actor });
  }

  // Trace-derived filters (model, tier, hadSensitive, hadBlocked, outcome, source)
  const hasTraceFilters =
    filters.model !== undefined ||
    filters.tier !== undefined ||
    filters.hadSensitive !== undefined ||
    filters.hadBlocked !== undefined ||
    filters.outcome !== undefined ||
    filters.source !== undefined;

  if (hasTraceFilters) {
    const traceFilter = {};
    if (filters.model !== undefined) traceFilter['summary.model'] = filters.model;
    if (filters.tier !== undefined) traceFilter['summary.tier'] = filters.tier;
    if (filters.hadSensitive === true) traceFilter['summary.entityCount'] = { $gt: 0 };
    if (filters.hadSensitive === false) traceFilter['summary.entityCount'] = { $lte: 0 };
    if (filters.hadBlocked === true) traceFilter['summary.blockedChunkCount'] = { $gt: 0 };
    if (filters.hadBlocked === false) traceFilter['summary.blockedChunkCount'] = { $lte: 0 };
    if (filters.outcome !== undefined) traceFilter.status = filters.outcome;
    if (filters.source !== undefined) traceFilter.source = filters.source;

    const matchingTraces = await Trace.find(traceFilter).select({ traceId: 1 }).lean();
    const traceIds = matchingTraces.map((t) => t.traceId);
    if (traceIds.length === 0) {
      return { empty: true };
    }
    andClauses.push({ traceId: { $in: traceIds } });
  }

  // Compound cursor pagination
  if (filters.cursor) {
    const decoded = decodeAuditCursor(filters.cursor);
    if (!decoded) {
      return { invalidCursor: true };
    }
    andClauses.push({
      $or: [
        { at: { $lt: decoded.at } },
        { at: decoded.at, _id: { $lt: decoded.id } },
      ],
    });
  }

  if (andClauses.length === 0) return { query: {} };
  if (andClauses.length === 1) return { query: andClauses[0] };
  return { query: { $and: andClauses } };
}

/**
 * Hydrate raw AuditLog documents with User actor info and Trace summaries (never raw text).
 * @param {Array<Record<string, any>>} entries
 */
async function hydrateAuditEntries(entries) {
  if (entries.length === 0) return [];

  const actorIds = Array.from(
    new Set(entries.map((e) => e.actorId).filter((id) => mongoose.isValidObjectId(id)))
  );
  const traceIds = Array.from(new Set(entries.map((e) => e.traceId).filter(Boolean)));

  const [users, traces] = await Promise.all([
    actorIds.length > 0
      ? User.find({ _id: { $in: actorIds } })
          .select({ name: 1, email: 1, role: 1 })
          .lean()
      : [],
    traceIds.length > 0
      ? Trace.find({ traceId: { $in: traceIds } })
          .select({
            traceId: 1,
            status: 1,
            source: 1,
            summary: 1,
          })
          .lean()
      : [],
  ]);

  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const traceMap = new Map(traces.map((t) => [t.traceId, t]));

  return entries.map((entry) => {
    const u = userMap.get(entry.actorId);
    const actor = u
      ? { id: String(u._id), name: u.name, email: u.email, role: u.role }
      : { id: entry.actorId, name: entry.actorId, email: null, role: null };

    const t = entry.traceId ? traceMap.get(entry.traceId) : null;
    const summary =
      t && entry.action === 'chat.request'
        ? {
            tier: t.summary?.tier ?? null,
            model: t.summary?.model ?? null,
            selfHosted: t.summary?.selfHosted ?? null,
            tokensIn: t.summary?.tokensIn ?? 0,
            tokensOut: t.summary?.tokensOut ?? 0,
            cost: t.summary?.cost ?? 0,
            entityCount: t.summary?.entityCount ?? 0,
            blockedChunkCount: t.summary?.blockedChunkCount ?? 0,
            outcome: t.status ?? null,
            source: t.source ?? 'chat',
          }
        : null;

    return {
      id: String(entry._id),
      at: entry.at,
      action: entry.action,
      actor,
      sessionId: entry.sessionId ?? null,
      traceId: entry.traceId ?? null,
      summary,
      meta: sanitizeAuditMeta(entry.meta),
    };
  });
}

/**
 * Query audit logs with filters and cursor pagination (newest first).
 * @param {z.infer<typeof auditFilterSchema>} filters
 */
export async function queryAuditLogs(filters) {
  const built = await buildAuditMongoFilter(filters);
  if (built.invalidCursor) {
    const err = new Error('Invalid cursor parameter.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  if (built.empty) {
    return { items: [], nextCursor: null };
  }

  const limit = filters.limit;
  const docs = await AuditLog.find(built.query)
    .sort({ at: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = docs.length > limit;
  const pageDocs = hasMore ? docs.slice(0, limit) : docs;
  const last = pageDocs[pageDocs.length - 1];
  const nextCursor = hasMore && last ? encodeAuditCursor(last.at, last._id) : null;

  const items = await hydrateAuditEntries(pageDocs);
  return { items, nextCursor };
}

/**
 * Query audit logs for export, capped at maxRows.
 * @param {z.infer<typeof auditFilterSchema>} filters
 * @param {number} maxRows
 */
export async function queryAuditLogsForExport(filters, maxRows) {
  const built = await buildAuditMongoFilter({ ...filters, cursor: undefined });
  if (built.empty) {
    return { items: [], truncated: false };
  }

  const docs = await AuditLog.find(built.query)
    .sort({ at: -1, _id: -1 })
    .limit(maxRows + 1)
    .lean();

  const truncated = docs.length > maxRows;
  const capped = truncated ? docs.slice(0, maxRows) : docs;
  const items = await hydrateAuditEntries(capped);
  return { items, truncated };
}

/**
 * Compute aggregate summary metrics from traces in [from, to].
 * @param {{ from?: Date, to?: Date }} range
 */
export async function getAuditSummary({ from, to } = {}) {
  const match = {};
  if (from || to) {
    match.createdAt = {};
    if (from) match.createdAt.$gte = from;
    if (to) match.createdAt.$lte = to;
  }

  const [agg] = await Trace.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        requests: { $sum: 1 },
        requestsWithSensitive: {
          $sum: { $cond: [{ $gt: ['$summary.entityCount', 0] }, 1, 0] },
        },
        entitiesMasked: { $sum: { $ifNull: ['$summary.entityCount', 0] } },
        chunksBlocked: { $sum: { $ifNull: ['$summary.blockedChunkCount', 0] } },
        escalations: { $sum: { $cond: [{ $eq: ['$summary.escalated', true] }, 1, 0] } },
        failedOrAborted: {
          $sum: { $cond: [{ $in: ['$status', ['error', 'aborted']] }, 1, 0] },
        },
        users: { $addToSet: '$userId' },
      },
    },
  ]);

  if (!agg) {
    return {
      requests: 0,
      requestsWithSensitive: 0,
      entitiesMasked: 0,
      chunksBlocked: 0,
      escalations: 0,
      failedOrAborted: 0,
      distinctUsers: 0,
    };
  }

  return {
    requests: agg.requests,
    requestsWithSensitive: agg.requestsWithSensitive,
    entitiesMasked: agg.entitiesMasked,
    chunksBlocked: agg.chunksBlocked,
    escalations: agg.escalations,
    failedOrAborted: agg.failedOrAborted,
    distinctUsers: Array.isArray(agg.users) ? agg.users.length : 0,
  };
}
