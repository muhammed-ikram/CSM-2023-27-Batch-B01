import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { SessionAttachment } from '../models/sessionAttachment.js';
import { createSidecarClient } from '../services/sidecar.js';
import { initVault } from '../services/vault/index.js';

/**
 * Create POST /api/attachments router.
 * Parses uploaded files via sidecar /parse, encrypts extracted text bound to userId,
 * stores in session_attachments with TTL, and NEVER writes to Qdrant.
 */
export function createAttachmentsRouter(options = {}) {
  const env = options.env || getEnv();
  const router = express.Router();
  const authenticate = options.authenticate;
  const getVaultStack = () => options.vaultStack || initVault();
  const sidecar = options.sidecarClient || createSidecarClient({ env });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: (env.MAX_UPLOAD_MB || 15) * 1024 * 1024,
      files: 1,
    },
  });

  router.use(authenticate);
  router.use(
    createUserRateLimiter({
      windowMinutes: env.CHAT_RATE_LIMIT_WINDOW_MINUTES || 10,
      limit: options.rateLimitMax ?? env.CHAT_RATE_LIMIT_MAX ?? 30,
    })
  );

  router.post('/', (req, res, next) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: {
              code: 'FILE_TOO_LARGE',
              message: `File exceeds the maximum allowed size of ${env.MAX_UPLOAD_MB} MB.`,
              requestId: req.id,
            },
          });
        }
        return next(uploadErr);
      }

      try {
        if (!req.file) {
          return res.status(400).json({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'A file upload in the "file" field is required.',
              requestId: req.id,
            },
          });
        }

        const requestedSessionId =
          typeof req.body?.sessionId === 'string' && req.body.sessionId.trim()
            ? req.body.sessionId.trim()
            : null;

        const stack = getVaultStack();
        const { sessionId } = await stack.vault.resolveOrCreateSession({
          sessionId: requestedSessionId,
          userId: String(req.user.id),
        });

        const safeFilename = path.basename(req.file.originalname || 'attachment');
        const parsed = await sidecar.parseFile({
          buffer: req.file.buffer,
          filename: safeFilename,
          mimeType: req.file.mimetype || 'application/octet-stream',
        });

        let extractedText = '';
        if (typeof parsed?.text === 'string' && parsed.text.length > 0) {
          extractedText = parsed.text;
        } else if (Array.isArray(parsed?.pages)) {
          extractedText = parsed.pages.map((p) => String(p?.text || '')).join('\n\n');
        }

        const codePoints = Array.from(extractedText);
        const maxChars = env.ATTACHMENT_MAX_CHARS || 20000;
        let truncated = false;
        let storedText = extractedText;
        if (codePoints.length > maxChars) {
          storedText = codePoints.slice(0, maxChars).join('');
          truncated = true;
        }

        const chars = Array.from(storedText).length;
        const pageCount =
          Number.isInteger(parsed?.metadata?.pageCount) && parsed.metadata.pageCount > 0
            ? parsed.metadata.pageCount
            : Array.isArray(parsed?.pages) && parsed.pages.length > 0
              ? parsed.pages.length
              : 1;

        const textEncrypted = stack.crypto.encryptOwned({
          ownerId: String(req.user.id),
          purpose: 'attachment',
          plaintext: storedText,
        });

        const attachmentId = randomUUID();
        const createdAt = new Date();
        const expiresAt = new Date(
          createdAt.getTime() + (env.ATTACHMENT_TTL_HOURS || 24) * 3600 * 1000
        );

        await SessionAttachment.create({
          attachmentId,
          sessionId,
          userId: String(req.user.id),
          filename: safeFilename,
          pageCount,
          chars,
          truncated,
          textEncrypted,
          createdAt,
          expiresAt,
        });

        return res.status(201).json({
          attachmentId,
          sessionId,
          filename: safeFilename,
          pageCount,
          chars,
          truncated,
        });
      } catch (err) {
        return next(err);
      }
    });
  });

  return router;
}
