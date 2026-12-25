import { Router } from 'express';
import { getEnv } from '../config/env.js';
import { createUserRateLimiter } from '../middleware/userRateLimit.js';
import {
  auditExportQuerySchema,
  auditFilterSchema,
  auditSummaryQuerySchema,
  getAuditSummary,
  queryAuditLogs,
  queryAuditLogsForExport,
  serializeAuditCsv,
} from '../services/audit/auditQueryService.js';
import { createAuditEntry as defaultAudit } from '../services/vault/audit.js';

/**
 * Create admin audit log routes (mounted under /api/admin/audit, already authenticated + admin-only):
 * - GET /api/admin/audit
 * - GET /api/admin/audit/summary
 * - POST /api/admin/audit/opened
 * - GET /api/admin/audit/export
 */
export function createAdminAuditRouter(options = {}) {
  const env = options.env || getEnv();
  const audit = options.audit || defaultAudit;
  const router = Router();

  router.use(
    createUserRateLimiter({
      windowMinutes: 10,
      limit: options.rateLimitMax ?? 120,
      message: 'Audit rate limit exceeded. Please try again shortly.',
    })
  );

  router.get('/', async (req, res, next) => {
    try {
      const parsed = auditFilterSchema.safeParse(req.query);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'query'}: ${i.message}`)
          .join('; ');
        return res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: msg, requestId: req.id },
        });
      }

      const result = await queryAuditLogs(parsed.data);
      return res.status(200).json(result);
    } catch (err) {
      if (err?.statusCode === 400) {
        return res.status(400).json({
          error: { code: err.code || 'VALIDATION_ERROR', message: err.message, requestId: req.id },
        });
      }
      return next(err);
    }
  });

  router.get('/summary', async (req, res, next) => {
    try {
      const parsed = auditSummaryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'query'}: ${i.message}`)
          .join('; ');
        return res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: msg, requestId: req.id },
        });
      }

      const summary = await getAuditSummary(parsed.data);
      return res.status(200).json({ summary });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/opened', async (req, res, next) => {
    try {
      await audit({
        actorId: String(req.user.id),
        action: 'audit.view',
        meta: {},
      });
      return res.status(200).json({ recorded: true });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/export', async (req, res, next) => {
    try {
      const parsed = auditExportQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'query'}: ${i.message}`)
          .join('; ');
        return res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: msg, requestId: req.id },
        });
      }

      const { format, ...filters } = parsed.data;
      const maxRows = env.EXPORT_MAX_ROWS ?? 5000;
      const { items, truncated } = await queryAuditLogsForExport(filters, maxRows);

      const filterSummary = {};
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && k !== 'limit' && k !== 'cursor') {
          filterSummary[k] = v instanceof Date ? v.toISOString() : v;
        }
      }

      await audit({
        actorId: String(req.user.id),
        action: 'audit.export',
        meta: {
          format,
          rowCount: items.length,
          filters: filterSummary,
        },
      });

      const dateSlug = new Date().toISOString().slice(0, 10);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Export-Truncated', truncated ? 'true' : 'false');

      if (format === 'json') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="sentinel-audit-${dateSlug}.json"`
        );
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.status(200).send(JSON.stringify({ items, rowCount: items.length, truncated }, null, 2));
      }

      const csv = serializeAuditCsv(items);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="sentinel-audit-${dateSlug}.csv"`
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      return res.status(200).send(csv);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
