import { randomUUID } from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { requireRole } from '../middleware/auth.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { createPipelineOrchestrator } from '../pipeline/orchestrator.js';

const chatBodySchema = z
  .object({
    message: z.string().min(1, 'message is required'),
    sessionId: z.string().min(1).max(128).optional(),
    attachmentIds: z.array(z.string().min(1)).optional(),
    options: z
      .object({
        demo: z.boolean().optional(),
      })
      .optional(),
  })
  .strict();

const compareBodySchema = z
  .object({
    message: z.string().min(1, 'message is required'),
    sessionId: z.string().min(1).max(128).optional(),
    attachmentIds: z.array(z.string().min(1)).optional(),
    department: z.enum(['HR', 'Finance', 'Engineering', 'Sales', 'all']).default('Engineering'),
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
 * Create /api/chat and /api/chat/compare router.
 * No compression middleware is applied to these SSE routes.
 */
export function createChatRouter(options = {}) {
  const env = options.env || getEnv();
  const router = express.Router();
  const authenticate = options.authenticate;
  const orchestrator = options.orchestrator || createPipelineOrchestrator({ env });
  const heartbeatMs = options.sseHeartbeatMs ?? 15000;

  router.use(authenticate);
  router.use(
    createUserRateLimiter({
      windowMinutes: env.CHAT_RATE_LIMIT_WINDOW_MINUTES || 10,
      limit: options.rateLimitMax ?? env.CHAT_RATE_LIMIT_MAX ?? 30,
      message: 'Chat rate limit exceeded. Please try again later.',
    })
  );

  router.post('/', async (req, res, next) => {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid chat request: ${summary}`,
          requestId: req.id,
        },
      });
    }

    const { message, sessionId, attachmentIds, options: reqOpts } = parsed.data;
    // options.demo is ONLY honoured for admin
    const demo = req.user.role === 'admin' && Boolean(reqOpts?.demo);
    const stream = req.query.stream !== 'false';

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    if (!stream) {
      try {
        const result = await orchestrator.runPipeline({
          user: req.user,
          message,
          sessionId: sessionId || null,
          attachmentIds: attachmentIds || [],
          options: { demo, stream: false },
          signal: controller.signal,
        });

        if (!result.ok) {
          const statusCode = result.error?.statusCode || 500;
          return res.status(statusCode).json({
            error: {
              code: result.error?.code || 'PIPELINE_ERROR',
              message: result.error?.message || 'Chat pipeline failed.',
              requestId: req.id,
            },
            traceId: result.traceId,
            stages: result.stages,
          });
        }

        return res.status(200).json({
          traceId: result.traceId,
          sessionId: result.sessionId,
          answer: result.answer,
          summary: result.summary,
          traceSaved: result.traceSaved,
          stages: result.stages,
        });
      } catch (err) {
        return next(err);
      }
    }

    // Default: Server-Sent Events
    const sse = initSse(req, res, heartbeatMs);
    try {
      const result = await orchestrator.runPipeline({
        user: req.user,
        message,
        sessionId: sessionId || null,
        attachmentIds: attachmentIds || [],
        options: { demo, stream: true },
        signal: controller.signal,
        emit: (stageResult) => sse.sendEvent('stage', stageResult),
      });

      if (!result.ok) {
        sse.sendEvent('error', {
          code: result.error?.code || 'PIPELINE_ERROR',
          message: result.error?.message || 'Chat pipeline failed.',
        });
      } else {
        sse.sendEvent('result', {
          traceId: result.traceId,
          sessionId: result.sessionId,
          answer: result.answer,
          summary: result.summary,
          traceSaved: result.traceSaved,
        });
      }
    } catch (err) {
      sse.sendEvent('error', {
        code: err?.code || 'PIPELINE_ERROR',
        message: 'Chat pipeline failed.',
      });
    } finally {
      sse.close();
    }
  });

  router.post('/compare', requireRole('admin'), async (req, res, next) => {
    const parsed = compareBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid compare request: ${summary}`,
          requestId: req.id,
        },
      });
    }

    const { message, sessionId, attachmentIds, department } = parsed.data;
    const useSse =
      req.query.stream === 'true' ||
      (typeof req.headers.accept === 'string' &&
        req.headers.accept.includes('text/event-stream') &&
        req.query.stream !== 'false');

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const compareId = randomUUID();
    const roleSpecs = [
      { role: 'intern', department },
      { role: 'employee', department },
      { role: 'manager', department },
      { role: 'admin', department: 'all' },
    ];

    const sse = useSse ? initSse(req, res, heartbeatMs) : null;
    const emitStage = sse ? (stageResult) => sse.sendEvent('stage', stageResult) : undefined;

    try {
      const prefix = await orchestrator.runSharedPrefix({
        user: req.user,
        message,
        sessionId: sessionId || null,
        attachmentIds: attachmentIds || [],
        options: { demo: true, stream: useSse },
        signal: controller.signal,
        emit: emitStage,
      });

      if (!prefix.ok) {
        if (sse) {
          sse.sendEvent('error', {
            code: prefix.error?.code || 'PIPELINE_ERROR',
            message: prefix.error?.message || 'Compare pipeline failed.',
          });
          sse.close();
          return;
        }
        return res.status(prefix.error?.statusCode || 500).json({
          error: {
            code: prefix.error?.code || 'PIPELINE_ERROR',
            message: prefix.error?.message || 'Compare pipeline failed.',
            requestId: req.id,
          },
        });
      }

      const results = [];
      for (const spec of roleSpecs) {
        if (controller.signal.aborted) break;

        const roleUser = {
          id: req.user.id,
          name: `${spec.role} (${spec.department})`,
          role: spec.role,
          department: spec.department,
        };

        const run = await orchestrator.runFromRetrieve({
          user: roleUser,
          shared: prefix.shared,
          compareId,
          options: { demo: true, stream: useSse, source: 'compare' },
          signal: controller.signal,
          emit: emitStage,
        });

        const entry = {
          role: spec.role,
          department: spec.department,
          traceId: run.traceId,
          answer: run.answer ?? null,
          summary: run.summary,
          blockedChunks: run.blockedChunks || [],
          retrieved: run.retrieved || [],
          counts: run.counts || { revealed: 0, masked: 0, redacted: 0 },
        };
        results.push(entry);

        if (sse) {
          sse.sendEvent('compare_role', entry);
        }
      }

      const payload = { compareId, results };
      if (sse) {
        sse.sendEvent('result', payload);
        sse.close();
        return;
      }
      return res.status(200).json(payload);
    } catch (err) {
      if (sse) {
        sse.sendEvent('error', {
          code: err?.code || 'PIPELINE_ERROR',
          message: 'Compare pipeline failed.',
        });
        sse.close();
        return;
      }
      return next(err);
    }
  });

  return router;
}
