import express from 'express';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { Trace } from '../models/trace.js';
import {
  createDemaskResolver as defaultCreateDemaskResolver,
  getActivePolicy as defaultGetActivePolicy,
} from '../services/policy/index.js';
import { createAuditEntry } from '../services/vault/audit.js';
import { initVault } from '../services/vault/index.js';

/**
 * Create GET /api/traces/:id router.
 */
export function createTracesRouter(options = {}) {
  const env = options.env || getEnv();
  const router = express.Router();
  const authenticate = options.authenticate;
  const getVaultStack = () => options.vaultStack || initVault();
  const createDemaskResolver = options.createDemaskResolver || defaultCreateDemaskResolver;
  const getActivePolicy = options.getActivePolicy || defaultGetActivePolicy;
  const audit = options.audit || createAuditEntry;

  router.use(authenticate);
  router.use(
    createUserRateLimiter({
      windowMinutes: env.CHAT_RATE_LIMIT_WINDOW_MINUTES || 10,
      limit: options.rateLimitMax ?? (env.CHAT_RATE_LIMIT_MAX || 30) * 2,
    })
  );

  router.get('/:id', async (req, res, next) => {
    try {
      const traceId = String(req.params.id || '').trim();
      const trace = await Trace.findOne({ traceId }).lean();

      if (!trace) {
        return res.status(404).json({
          error: {
            code: 'TRACE_NOT_FOUND',
            message: 'Trace not found',
            requestId: req.id,
          },
        });
      }

      const isOwner = trace.userId === String(req.user.id);
      const isAdmin = req.user.role === 'admin';
      if (!isOwner && !isAdmin) {
        return res.status(404).json({
          error: {
            code: 'TRACE_NOT_FOUND',
            message: 'Trace not found',
            requestId: req.id,
          },
        });
      }

      const stack = getVaultStack();
      let originalPrompt = null;
      if (trace.originalPromptEncrypted) {
        originalPrompt = stack.crypto.decryptOwned({
          ownerId: trace.userId,
          purpose: 'trace_prompt',
          encrypted: trace.originalPromptEncrypted,
        });
      }

      if (isAdmin) {
        await audit({
          actorId: String(req.user.id),
          action: 'trace.view',
          sessionId: trace.sessionId,
          traceId: trace.traceId,
          meta: {
            targetUserId: trace.userId,
            ownTrace: isOwner,
          },
        });
      }

      const policy = req.policy || (await getActivePolicy());
      let answer = null;
      let demask = { role: req.user.role, revealed: [], masked: [], redacted: [], unknown: [] };
      let vaultExpired = false;

      if (typeof trace.maskedResponse === 'string') {
        const resolver = createDemaskResolver({ role: req.user.role, policy });
        const demasked = await stack.demaskText({
          text: trace.maskedResponse,
          sessionId: trace.sessionId,
          resolver,
          actor: String(req.user.id),
          traceId: trace.traceId,
        });
        answer = demasked.text;
        demask = {
          role: req.user.role,
          revealed: demasked.revealed,
          masked: demasked.masked,
          redacted: demasked.redacted,
          unknown: demasked.unknown,
        };
        vaultExpired = demasked.unknown.length > 0;
      }

      return res.status(200).json({
        traceId: trace.traceId,
        userId: trace.userId,
        role: trace.role,
        department: trace.department,
        sessionId: trace.sessionId,
        compareId: trace.compareId ?? null,
        createdAt: trace.createdAt,
        status: trace.status,
        originalPrompt,
        maskedPromptPreview: trace.maskedPromptPreview,
        stages: trace.stages,
        maskedResponse: trace.maskedResponse,
        answer,
        demask,
        vaultExpired,
        summary: trace.summary,
        traceSaved: trace.traceSaved,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

/**
 * Create GET /api/me/history router (caller's own traces, newest first, summaries only).
 */
export function createHistoryRouter(options = {}) {
  const env = options.env || getEnv();
  const router = express.Router();
  const authenticate = options.authenticate;

  router.use(authenticate);
  router.use(
    createUserRateLimiter({
      windowMinutes: env.CHAT_RATE_LIMIT_WINDOW_MINUTES || 10,
      limit: options.rateLimitMax ?? (env.CHAT_RATE_LIMIT_MAX || 30) * 2,
    })
  );

  router.get('/history', async (req, res, next) => {
    try {
      const rawLimit = Number(req.query.limit);
      const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;
      const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim()
        ? req.query.cursor.trim()
        : null;

      const filter = { userId: String(req.user.id) };
      if (cursor) {
        if (!mongoose.isValidObjectId(cursor)) {
          return res.status(400).json({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid cursor parameter.',
              requestId: req.id,
            },
          });
        }
        filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
      }

      const docs = await Trace.find(filter)
        .select({
          traceId: 1,
          createdAt: 1,
          status: 1,
          maskedPromptPreview: 1,
          'summary.tier': 1,
          'summary.model': 1,
          'summary.cost': 1,
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

      const hasMore = docs.length > limit;
      const pageDocs = hasMore ? docs.slice(0, limit) : docs;
      const nextCursor = hasMore ? String(pageDocs[pageDocs.length - 1]._id) : null;

      const items = pageDocs.map((d) => ({
        traceId: d.traceId,
        createdAt: d.createdAt,
        status: d.status,
        tier: d.summary?.tier ?? null,
        model: d.summary?.model ?? null,
        cost: d.summary?.cost ?? 0,
        maskedPromptPreview: d.maskedPromptPreview || '',
      }));

      return res.status(200).json({ items, nextCursor });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
