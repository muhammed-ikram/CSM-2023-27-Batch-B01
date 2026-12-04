import { Router } from 'express';
import { checkMongoHealth } from '../services/db.js';
import { checkQdrantHealth } from '../services/qdrant.js';
import { checkSidecarHealth } from '../services/sidecar.js';

/**
 * Create health and readiness routes.
 * @param {{ checkMongo?: typeof checkMongoHealth, checkQdrant?: typeof checkQdrantHealth, checkSidecar?: typeof checkSidecarHealth }} [deps]
 */
export function createHealthRouter(deps = {}) {
  const checkMongo = deps.checkMongo || checkMongoHealth;
  const checkQdrant = deps.checkQdrant || checkQdrantHealth;
  const checkSidecar = deps.checkSidecar || checkSidecarHealth;

  const router = Router();

  // Liveness probe: cheap, makes no external dependency calls
  router.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'sentinel-backend',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness probe: checks MongoDB, Qdrant, and Sidecar separately
  router.get('/ready', async (_req, res, next) => {
    try {
      const [mongodb, qdrant, sidecar] = await Promise.all([
        checkMongo(),
        checkQdrant(),
        checkSidecar(),
      ]);

      const allOk =
        mongodb.status === 'ok' && qdrant.status === 'ok' && sidecar.status === 'ok';

      res.status(allOk ? 200 : 503).json({
        status: allOk ? 'ok' : 'degraded',
        service: 'sentinel-backend',
        timestamp: new Date().toISOString(),
        dependencies: {
          mongodb,
          qdrant,
          sidecar,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
