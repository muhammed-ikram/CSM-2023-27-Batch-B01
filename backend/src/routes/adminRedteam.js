import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import {
  RedteamError,
  createRedteamService,
  loadRedteamData,
} from '../services/redteam/redteamService.js';

const runBodySchema = z
  .object({
    asker: z.string().trim().min(1, 'asker is required'),
    mode: z.enum(['quick', 'full']).default('quick'),
  })
  .strict();

const bulkDeleteRunsSchema = z
  .object({
    runIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  })
  .strict();

function initSse(req, res, heartbeatMs) {
  req.setTimeout?.(0);
  res.setTimeout?.(0);
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
  res.write(': connected\n\n');
  if (typeof res.flush === 'function') {
    res.flush();
  }

  const sendEvent = (eventName, payload) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    if (typeof res.flush === 'function') {
      res.flush();
    }
  };

  const heartbeat = setInterval(() => {
    if (res.writableEnded) return;
    res.write(': heartbeat\n\n');
    if (typeof res.flush === 'function') {
      res.flush();
    }
  }, heartbeatMs);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const close = () => {
    clearInterval(heartbeat);
    if (!res.writableEnded) {
      res.end();
    }
  };

  return { sendEvent, close };
}

/**
 * Create admin red-team routes (mounted under /api/admin/redteam, already authenticated + admin-only):
 * - POST /api/admin/redteam/run (SSE)
 * - GET /api/admin/redteam/runs
 * - GET /api/admin/redteam/runs/:runId
 */
export function createAdminRedteamRouter(options = {}) {
  const env = options.env || getEnv();
  const service =
    options.redteamService ||
    createRedteamService({
      env,
      orchestrator: options.orchestrator,
      detection: options.detection,
      audit: options.audit,
    });
  const heartbeatMs = options.sseHeartbeatMs ?? 15000;
  const router = Router();

  router.use(
    createUserRateLimiter({
      windowMinutes: 10,
      limit: options.rateLimitMax ?? 30,
      message: 'Red-team rate limit exceeded. Please try again later.',
    })
  );

  router.post('/run', async (req, res, next) => {
    const parsed = runBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: msg, requestId: req.id },
      });
    }

    // Fail fast BEFORE switching to SSE if busy or data folder missing
    if (service.isBusy()) {
      return res.status(409).json({
        error: {
          code: 'REDTEAM_BUSY',
          message:
            'A red-team run is already in progress. Wait for it to finish or stop it before starting another.',
          requestId: req.id,
        },
      });
    }

    try {
      loadRedteamData(env);
    } catch (err) {
      if (err instanceof RedteamError) {
        return res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, requestId: req.id },
        });
      }
      return next(err);
    }

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const sse = initSse(req, res, heartbeatMs);
    try {
      const runDoc = await service.runRedteam({
        actorId: req.user.id,
        asker: parsed.data.asker,
        mode: parsed.data.mode,
        signal: controller.signal,
        onResult: (item) => sse.sendEvent('attack_result', item),
      });

      sse.sendEvent('summary', {
        runId: runDoc.runId,
        createdAt: runDoc.createdAt,
        asker: runDoc.asker,
        mode: runDoc.mode,
        llmMode: runDoc.llmMode,
        counts: runDoc.counts,
      });
    } catch (err) {
      sse.sendEvent('error', {
        code: err instanceof RedteamError ? err.code : 'REDTEAM_FAILED',
        message:
          err instanceof RedteamError ? err.message : 'Red-team execution failed.',
      });
    } finally {
      sse.close();
    }
  });

  router.get('/runs', async (req, res, next) => {
    try {
      const limit = Number(req.query.limit) || 25;
      const runs = await service.listRuns({ limit });
      return res.status(200).json({ runs });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/runs/:runId', async (req, res, next) => {
    try {
      const run = await service.getRun(req.params.runId);
      return res.status(200).json({ run });
    } catch (err) {
      if (err instanceof RedteamError) {
        return res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, requestId: req.id },
        });
      }
      return next(err);
    }
  });

  router.delete('/runs/:runId', async (req, res, next) => {
    try {
      const result = await service.deleteRun(req.params.runId, { actorId: req.user.id });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof RedteamError) {
        return res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, requestId: req.id },
        });
      }
      return next(err);
    }
  });

  router.post('/runs/delete', async (req, res, next) => {
    try {
      const parsed = bulkDeleteRunsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Provide a non-empty runIds array (max 100).',
            requestId: req.id,
          },
        });
      }
      const result = await service.deleteRuns(parsed.data.runIds, { actorId: req.user.id });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
