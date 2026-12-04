import { randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * Assign a unique requestId to every request, expose it via X-Request-Id,
 * and attach a child pino logger with requestId bound.
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.get('x-request-id');
  const id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  req.id = id;
  req.log = logger.child({ requestId: id });
  res.setHeader('X-Request-Id', id);
  next();
}
