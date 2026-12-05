import { Router } from 'express';
import { requireRole } from '../middleware/auth.js';
import {
  createDictionaryTerm,
  deleteDictionaryTerm,
  listDictionaryTerms,
} from '../services/dictionary/dictionaryService.js';
import {
  PolicyValidationError,
  getActivePolicy as defaultGetActivePolicy,
  updatePolicy as defaultUpdatePolicy,
} from '../services/policy/index.js';

/**
 * Create admin routes (all require admin role):
 * - GET /api/admin/policy
 * - PUT /api/admin/policy
 * - GET /api/admin/dictionary
 * - POST /api/admin/dictionary
 * - DELETE /api/admin/dictionary/:id
 * @param {{ authenticate: import('express').RequestHandler, getActivePolicy?: typeof defaultGetActivePolicy, updatePolicy?: typeof defaultUpdatePolicy }} options
 */
export function createAdminRouter(options) {
  const {
    authenticate,
    getActivePolicy = defaultGetActivePolicy,
    updatePolicy = defaultUpdatePolicy,
  } = options;

  const router = Router();
  router.use(authenticate, requireRole('admin'));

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

  return router;
}
