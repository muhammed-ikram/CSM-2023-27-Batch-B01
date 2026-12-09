import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Create a per-user Express rate limiter that returns 429 with a `Retry-After` header.
 * Must be mounted after `authenticate` so `req.user.id` is populated.
 * @param {{ windowMinutes: number, limit: number, message?: string }} options
 */
export function createUserRateLimiter({
  windowMinutes = 10,
  limit = 30,
  message = 'Too many requests. Please try again later.',
}) {
  const windowMs = windowMinutes * 60 * 1000;
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) =>
      req.user?.id ? `user:${req.user.id}` : ipKeyGenerator(req.ip || '127.0.0.1'),
    handler: (req, res) => {
      const retryAfterSec = Math.max(1, Math.ceil(windowMs / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          requestId: req.id,
        },
      });
    },
  });
}
