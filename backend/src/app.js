import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { getEnv } from './config/env.js';
import { logger as defaultLogger } from './config/logger.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createAuthenticateMiddleware } from './middleware/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createMetaRouter } from './routes/meta.js';
import { createAuthRouter } from './routes/auth.js';
import { createAdminRouter } from './routes/admin.js';
import { createAttachmentsRouter } from './routes/attachments.js';
import { createChatRouter } from './routes/chat.js';
import { createHistoryRouter, createTracesRouter } from './routes/traces.js';
import { createPlaygroundRouter } from './routes/playground.js';
import { getActivePolicy, updatePolicy } from './services/policy/index.js';

/**
 * Build and configure the Express application.
 * @param {{ healthDeps?: Parameters<typeof createHealthRouter>[0], env?: ReturnType<typeof getEnv>, logger?: import('pino').Logger, policyService?: { getActivePolicy: typeof getActivePolicy, updatePolicy: typeof updatePolicy }, audit?: typeof import('./services/vault/audit.js').createAuditEntry }} [options]
 */
export function createApp(options = {}) {
  const env = options.env || getEnv();
  const logger = options.logger || defaultLogger;
  const policyService = options.policyService || { getActivePolicy, updatePolicy };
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
        // Disallowed origin: omit CORS allow headers cleanly
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      optionsSuccessStatus: 204,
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

  const authenticate = createAuthenticateMiddleware({
    env,
    getActivePolicy: policyService.getActivePolicy,
  });

  app.use('/api', createHealthRouter(options.healthDeps));
  app.use('/api/meta', createMetaRouter({ authenticate, env }));
  app.use(
    '/api/auth',
    createAuthRouter({
      env,
      authenticate,
      audit: options.audit,
      logger,
    })
  );
  app.use(
    '/api/admin',
    createAdminRouter({
      authenticate,
      env,
      getActivePolicy: policyService.getActivePolicy,
      updatePolicy: policyService.updatePolicy,
      documentService: options.documentService,
      vaultStack: options.vaultStack,
      audit: options.audit,
      orchestrator: options.orchestrator,
      detection: options.detection,
      redteamService: options.redteamService,
      sseHeartbeatMs: options.sseHeartbeatMs,
      adminRateLimitMax: options.adminRateLimitMax,
    })
  );
  app.use(
    '/api/attachments',
    createAttachmentsRouter({
      authenticate,
      env,
      vaultStack: options.vaultStack,
      sidecarClient: options.sidecarClient,
      rateLimitMax: options.chatRateLimitMax,
    })
  );
  app.use(
    '/api/chat',
    createChatRouter({
      authenticate,
      env,
      orchestrator: options.orchestrator,
      sseHeartbeatMs: options.sseHeartbeatMs,
      rateLimitMax: options.chatRateLimitMax,
    })
  );
  app.use(
    '/api/traces',
    createTracesRouter({
      authenticate,
      env,
      vaultStack: options.vaultStack,
      getActivePolicy: policyService.getActivePolicy,
      createDemaskResolver: options.createDemaskResolver,
      audit: options.audit,
      rateLimitMax: options.chatRateLimitMax,
    })
  );
  app.use(
    '/api/me',
    createHistoryRouter({
      authenticate,
      env,
      rateLimitMax: options.chatRateLimitMax,
    })
  );
  app.use(
    '/api/playground',
    createPlaygroundRouter({
      authenticate,
      env,
      detection: options.detection,
      rateLimitMax: options.chatRateLimitMax,
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
