import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Catch-all 404 handler for unmatched routes.
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      message: `Route ${req.method} ${req.originalUrl} not found`,
      code: 'NOT_FOUND',
      requestId: req.id,
    },
  });
}

/**
 * Central Express error handler. Never leaks stack traces in production.
 */
export function errorHandler(err, req, res, _next) {
  const env = getEnv();
  const status = Number.isInteger(err.statusCode)
    ? err.statusCode
    : Number.isInteger(err.status)
      ? err.status
      : 500;

  const log = req.log || logger;
  log.error(
    {
      err: {
        message: err.message,
        code: err.code,
        status,
        stack: env.isProduction ? undefined : err.stack,
      },
    },
    'Unhandled request error'
  );

  const payload = {
    error: {
      message: env.isProduction && status >= 500 ? 'Internal server error' : err.message,
      code: err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
      requestId: req.id,
    },
  };

  if (!env.isProduction && err.stack) {
    payload.error.stack = err.stack;
  }

  res.status(status).json(payload);
}
