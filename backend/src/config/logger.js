import pino from 'pino';
import { getEnv } from './env.js';

/**
 * Create a structured pino logger configured for the current environment.
 * @param {string} [level]
 */
export function createLogger(level) {
  const env = getEnv();
  return pino({
    level: level || env.LOG_LEVEL,
    base: {
      service: 'sentinel-backend',
      env: env.NODE_ENV,
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.passwordHash',
        '*.token',
        '*.apiKey',
        '*.VAULT_MASTER_KEY',
        '*.JWT_SECRET',
      ],
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export const logger = createLogger();
