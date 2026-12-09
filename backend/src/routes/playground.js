import express from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { createDetectionService } from '../services/detection/detectionService.js';
import { dryRunMaskText } from '../services/masking/maskService.js';

/**
 * Create POST /api/playground/detect router.
 * Runs sidecar detection + dry-run local masking; writes NOTHING to the vault or MongoDB.
 */
export function createPlaygroundRouter(options = {}) {
  const env = options.env || getEnv();
  const router = express.Router();
  const authenticate = options.authenticate;
  const detection = options.detection || createDetectionService({ env });
  const maxTextChars = env.CHAT_MAX_MESSAGE_CHARS || 8000;

  const bodySchema = z
    .object({
      text: z.string().min(1, 'text is required'),
    })
    .strict();

  router.use(authenticate);
  router.use(
    createUserRateLimiter({
      windowMinutes: env.CHAT_RATE_LIMIT_WINDOW_MINUTES || 10,
      limit: options.rateLimitMax ?? env.CHAT_RATE_LIMIT_MAX ?? 30,
      message: 'Playground rate limit exceeded. Please try again later.',
    })
  );

  router.post('/detect', async (req, res, next) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: `Invalid playground request: ${summary}`,
          requestId: req.id,
        },
      });
    }

    const { text } = parsed.data;
    if (Array.from(text).length > maxTextChars) {
      return res.status(400).json({
        error: {
          code: 'TEXT_TOO_LONG',
          message: `Text exceeds maximum allowed length of ${maxTextChars} characters.`,
          requestId: req.id,
        },
      });
    }

    try {
      const detected = await detection.detectText(text);
      const masked = dryRunMaskText({ text, entities: detected.entities });

      return res.status(200).json({
        entities: detected.entities,
        maskedText: masked.maskedText,
        placeholders: masked.placeholders,
        droppedEntities: masked.droppedEntities,
        dictionaryTermsUsed: detected.dictionaryCount,
        mode: detected.mode,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
