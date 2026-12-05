import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { logger as defaultLogger } from '../config/logger.js';
import { loginUser } from '../services/auth/authService.js';
import { getReadableClassificationNames } from '../services/policy/index.js';
import { createAuditEntry } from '../services/vault/audit.js';

const loginBodySchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(1),
  })
  .strict();

/**
 * Create authentication routes: POST /api/auth/login and GET /api/auth/me.
 * @param {{ env?: ReturnType<typeof getEnv>, authenticate: import('express').RequestHandler, audit?: typeof createAuditEntry, logger?: import('pino').Logger }} options
 */
export function createAuthRouter(options) {
  const env = options.env || getEnv();
  const audit = options.audit || createAuditEntry;
  const logger = options.logger || defaultLogger;
  const { authenticate } = options;

  const router = Router();

  const windowMs = Math.round(env.LOGIN_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000);
  const loginLimiter = rateLimit({
    windowMs,
    limit: env.LOGIN_RATE_LIMIT_MAX,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res) {
      const resetTime = req.rateLimit?.resetTime;
      const retryAfterSec = resetTime
        ? Math.max(1, Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000))
        : Math.max(1, Math.ceil(windowMs / 1000));
      res.set('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          message: 'Too many login attempts. Please try again later.',
          code: 'RATE_LIMIT_EXCEEDED',
          requestId: req.id,
        },
      });
    },
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    const parsed = loginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: {
          message: 'Invalid login payload',
          code: 'VALIDATION_ERROR',
          requestId: req.id,
        },
      });
    }

    try {
      const result = await loginUser({
        email: parsed.data.email,
        password: parsed.data.password,
        env,
        audit,
        logger,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err.statusCode === 401) {
        return res.status(401).json({
          error: {
            message: err.message,
            code: err.code || 'INVALID_CREDENTIALS',
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.get('/me', authenticate, (req, res) => {
    const { id, name, email, role, department, clearance, scope } = req.user;
    const readableClassifications = getReadableClassificationNames(clearance, req.policy);
    return res.status(200).json({
      user: { id, name, email, role, department },
      clearance,
      scope,
      readableClassifications,
    });
  });

  return router;
}
