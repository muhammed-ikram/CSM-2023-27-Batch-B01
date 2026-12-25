import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { createAuditEntry as defaultAudit } from '../services/vault/audit.js';
import {
  listVaultSessionEntries,
  listVaultSessions,
  purgeVaultSession,
  revealVaultSessionEntries,
} from '../services/vault/vaultAdminService.js';

const sessionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().trim().max(128).optional().transform((v) => v || undefined),
});

const sessionIdParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((v) => !v.includes('\u0000'), 'Invalid sessionId');

const revealBodySchema = z
  .object({
    confirm: z.literal(true, {
      errorMap: () => ({ message: 'confirm must be true to reveal vault values.' }),
    }),
  })
  .strict();

/**
 * Create admin vault routes (mounted under /api/admin/vault, already authenticated + admin-only):
 * - GET /api/admin/vault/sessions
 * - GET /api/admin/vault/sessions/:sessionId/entries
 * - POST /api/admin/vault/sessions/:sessionId/reveal
 * - DELETE /api/admin/vault/sessions/:sessionId
 */
export function createAdminVaultRouter(options = {}) {
  const env = options.env || getEnv();
  const audit = options.audit || defaultAudit;
  const router = Router();

  router.use(
    createUserRateLimiter({
      windowMinutes: 10,
      limit: options.rateLimitMax ?? 60,
      message: 'Vault admin rate limit exceeded. Please try again shortly.',
    })
  );

  router.get('/sessions', async (req, res, next) => {
    try {
      const parsed = sessionsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid pagination parameters.',
            requestId: req.id,
          },
        });
      }
      const result = await listVaultSessions(parsed.data);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/sessions/:sessionId/entries', async (req, res, next) => {
    try {
      const parsedId = sessionIdParamSchema.safeParse(req.params.sessionId);
      if (!parsedId.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid sessionId.',
            requestId: req.id,
          },
        });
      }
      const entries = await listVaultSessionEntries(parsedId.data);
      return res.status(200).json({ sessionId: parsedId.data, entries });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/sessions/:sessionId/reveal', async (req, res, next) => {
    try {
      if (!env.VAULT_ADMIN_REVEAL_ENABLED) {
        return res.status(403).json({
          error: {
            code: 'VAULT_REVEAL_DISABLED',
            message:
              'Vault admin reveal is disabled in this environment (VAULT_ADMIN_REVEAL_ENABLED=false).',
            requestId: req.id,
          },
        });
      }

      const parsedId = sessionIdParamSchema.safeParse(req.params.sessionId);
      if (!parsedId.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid sessionId.',
            requestId: req.id,
          },
        });
      }

      const parsedBody = revealBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request body must include { "confirm": true }.',
            requestId: req.id,
          },
        });
      }

      const entries = await revealVaultSessionEntries({
        sessionId: parsedId.data,
        actorId: req.user.id,
        vaultStack: options.vaultStack,
        audit,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      return res.status(200).json({ sessionId: parsedId.data, entries });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/sessions/:sessionId', async (req, res, next) => {
    try {
      const parsedId = sessionIdParamSchema.safeParse(req.params.sessionId);
      if (!parsedId.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid sessionId.',
            requestId: req.id,
          },
        });
      }

      const result = await purgeVaultSession({
        sessionId: parsedId.data,
        actorId: req.user.id,
        audit,
      });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
