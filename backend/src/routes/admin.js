import { Router } from 'express';
import multer from 'multer';
import { getEnv } from '../config/env.js';
import { requireRole } from '../middleware/auth.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import { User } from '../models/user.js';
import {
  createDictionaryTerm,
  deleteDictionaryTerm,
  listDictionaryTerms,
} from '../services/dictionary/dictionaryService.js';
import {
  DocumentServiceError,
  createDocumentService,
} from '../services/documents/documentService.js';
import {
  PolicyValidationError,
  getActivePolicy as defaultGetActivePolicy,
  updatePolicy as defaultUpdatePolicy,
} from '../services/policy/index.js';
import { createAdminAuditRouter } from './adminAudit.js';
import { createAdminRedteamRouter } from './adminRedteam.js';
import { createAdminVaultRouter } from './adminVault.js';

/**
 * Create admin routes (all require admin role):
 * - GET /api/admin/policy
 * - PUT /api/admin/policy
 * - GET /api/admin/dictionary
 * - POST /api/admin/dictionary
 * - DELETE /api/admin/dictionary/:id
 * - POST /api/admin/documents
 * - GET /api/admin/documents
 * - GET /api/admin/documents/:docId
 * - GET /api/admin/documents/:docId/chunks
 * - PATCH /api/admin/documents/:docId
 * - DELETE /api/admin/documents/:docId
 * @param {{
 *   authenticate: import('express').RequestHandler,
 *   env?: ReturnType<typeof getEnv>,
 *   getActivePolicy?: typeof defaultGetActivePolicy,
 *   updatePolicy?: typeof defaultUpdatePolicy,
 *   documentService?: ReturnType<typeof createDocumentService>,
 * }} options
 */
export function createAdminRouter(options) {
  const {
    authenticate,
    env = getEnv(),
    getActivePolicy = defaultGetActivePolicy,
    updatePolicy = defaultUpdatePolicy,
    documentService = createDocumentService({ env }),
  } = options;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: Math.round(env.MAX_UPLOAD_MB * 1024 * 1024),
      files: 1,
    },
  });

  const router = Router();
  router.use(authenticate, requireRole('admin'));

  const usersRateLimiter = createUserRateLimiter({
    windowMinutes: 10,
    limit: options.adminRateLimitMax ?? 120,
    message: 'Admin users rate limit exceeded.',
  });

  router.get('/users', usersRateLimiter, async (_req, res, next) => {
    try {
      const docs = await User.find({})
        .select({ name: 1, email: 1, role: 1, department: 1, active: 1 })
        .sort({ role: 1, name: 1 })
        .lean();
      const users = docs.map((u) => ({
        id: String(u._id),
        name: u.name,
        email: u.email,
        role: u.role,
        department: u.department,
        active: Boolean(u.active),
      }));
      return res.status(200).json({ users });
    } catch (err) {
      return next(err);
    }
  });

  router.use(
    '/audit',
    createAdminAuditRouter({
      env,
      audit: options.audit,
      rateLimitMax: options.adminRateLimitMax,
    })
  );

  router.use(
    '/vault',
    createAdminVaultRouter({
      env,
      vaultStack: options.vaultStack,
      audit: options.audit,
      rateLimitMax: options.adminRateLimitMax,
    })
  );

  router.use(
    '/redteam',
    createAdminRedteamRouter({
      env,
      redteamService: options.redteamService,
      orchestrator: options.orchestrator,
      detection: options.detection,
      audit: options.audit,
      sseHeartbeatMs: options.sseHeartbeatMs,
      rateLimitMax: options.adminRateLimitMax,
    })
  );

  router.get('/policy', async (_req, res, next) => {
    try {
      const policy = await getActivePolicy();
      return res.status(200).json({ policy });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/policy', async (req, res, next) => {
    try {
      const policy = await updatePolicy(req.body, { actorId: req.user.id });
      return res.status(200).json({ policy });
    } catch (err) {
      if (err instanceof PolicyValidationError) {
        return res.status(400).json({
          error: {
            message: err.message,
            code: err.code,
            issues: err.issues,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.get('/dictionary', async (_req, res, next) => {
    try {
      const terms = await listDictionaryTerms();
      return res.status(200).json({ terms });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/dictionary', async (req, res, next) => {
    try {
      const term = await createDictionaryTerm(req.body);
      return res.status(201).json({ term });
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 409) {
        return res.status(err.statusCode).json({
          error: {
            message: err.message,
            code: err.code,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.delete('/dictionary/:id', async (req, res, next) => {
    try {
      const result = await deleteDictionaryTerm(req.params.id);
      return res.status(200).json(result);
    } catch (err) {
      if (err.statusCode === 400 || err.statusCode === 404) {
        return res.status(err.statusCode).json({
          error: {
            message: err.message,
            code: err.code,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  // Document ingestion & management routes
  router.post(
    '/documents',
    (req, res, next) => {
      upload.single('file')(req, res, (err) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
              error: {
                code: 'FILE_TOO_LARGE',
                message: `Uploaded file exceeds maximum allowed size of ${env.MAX_UPLOAD_MB} MB.`,
                requestId: req.id,
              },
            });
          }
          return res.status(400).json({
            error: {
              code: err.code || 'UPLOAD_ERROR',
              message: err.message,
              requestId: req.id,
            },
          });
        }
        return next(err);
      });
    },
    async (req, res, next) => {
      try {
        const document = await documentService.uploadDocument({
          file: req.file,
          fields: req.body,
          actorId: req.user.id,
        });
        return res.status(201).json({ document });
      } catch (err) {
        if (err instanceof DocumentServiceError) {
          return res.status(err.statusCode).json({
            error: {
              code: err.code,
              message: err.message,
              requestId: req.id,
            },
          });
        }
        return next(err);
      }
    }
  );

  router.get('/documents', async (_req, res, next) => {
    try {
      const documents = await documentService.listDocuments();
      return res.status(200).json({ documents });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/documents/:docId', async (req, res, next) => {
    try {
      const document = await documentService.getDocument(req.params.docId);
      return res.status(200).json({ document });
    } catch (err) {
      if (err instanceof DocumentServiceError) {
        return res.status(err.statusCode).json({
          error: {
            code: err.code,
            message: err.message,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.get('/documents/:docId/chunks', async (req, res, next) => {
    try {
      const result = await documentService.getDocumentChunks(req.params.docId, req.query);
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof DocumentServiceError) {
        return res.status(err.statusCode).json({
          error: {
            code: err.code,
            message: err.message,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.patch('/documents/:docId', async (req, res, next) => {
    try {
      const document = await documentService.updateDocument(req.params.docId, req.body, {
        actorId: req.user.id,
      });
      return res.status(200).json({ document });
    } catch (err) {
      if (err instanceof DocumentServiceError) {
        return res.status(err.statusCode).json({
          error: {
            code: err.code,
            message: err.message,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  router.delete('/documents/:docId', async (req, res, next) => {
    try {
      const result = await documentService.deleteDocument(req.params.docId, {
        actorId: req.user.id,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof DocumentServiceError) {
        return res.status(err.statusCode).json({
          error: {
            code: err.code,
            message: err.message,
            requestId: req.id,
          },
        });
      }
      return next(err);
    }
  });

  return router;
}
