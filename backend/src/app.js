import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { getEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createHealthRouter } from './routes/health.js';

/**
 * Build and configure the Express application.
 * @param {{ healthDeps?: Parameters<typeof createHealthRouter>[0], env?: ReturnType<typeof getEnv> }} [options]
 */
export function createApp(options = {}) {
  const env = options.env || getEnv();
  const app = express();

  // Running behind Render / Vercel reverse proxies
  app.set('trust proxy', 1);

  // Request ID + structured request logging
  app.use(requestIdMiddleware);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.id,
      customProps: (req) => ({ requestId: req.id }),
      autoLogging: {
        ignore: (req) => req.url === '/api/health',
      },
    })
  );

  // Security headers
  app.use(helmet());

  // CORS allowlist from CLIENT_ORIGIN (no wildcard in production)
  const allowlist = env.ALLOWED_ORIGINS;
  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser / same-origin requests with no Origin header
        if (!origin) return callback(null, true);
        if (!env.isProduction && allowlist.includes('*')) {
          return callback(null, true);
        }
        if (allowlist.includes(origin)) {
          return callback(null, true);
        }
        const err = new Error(`Origin ${origin} is not allowed by CORS`);
        err.statusCode = 403;
        err.code = 'CORS_NOT_ALLOWED';
        return callback(err);
      },
      credentials: true,
    })
  );

  // Global rate limiting (skip liveness probe)
  app.use(
    '/api',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.path === '/health',
    })
  );

  // JSON body parsing; file uploads in later phases will use in-memory buffers (no local disk writes)
  // Note: Do not add response compression middleware to SSE (text/event-stream) routes.
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createHealthRouter(options.healthDeps));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
