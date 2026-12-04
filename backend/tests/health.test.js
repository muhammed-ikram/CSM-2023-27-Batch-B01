import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('Health and readiness endpoints', () => {
  it('GET /api/health returns 200 without calling dependencies', async () => {
    const checkMongo = vi.fn();
    const checkQdrant = vi.fn();
    const checkSidecar = vi.fn();

    const app = createApp({
      healthDeps: { checkMongo, checkQdrant, checkSidecar },
    });

    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('sentinel-backend');
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(checkMongo).not.toHaveBeenCalled();
    expect(checkQdrant).not.toHaveBeenCalled();
    expect(checkSidecar).not.toHaveBeenCalled();
  });

  it('GET /api/ready returns 200 when all dependencies are ok', async () => {
    const app = createApp({
      healthDeps: {
        checkMongo: async () => ({ status: 'ok', latencyMs: 5 }),
        checkQdrant: async () => ({ status: 'ok', latencyMs: 8 }),
        checkSidecar: async () => ({ status: 'ok', latencyMs: 3 }),
      },
    });

    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.dependencies).toEqual({
      mongodb: { status: 'ok', latencyMs: 5 },
      qdrant: { status: 'ok', latencyMs: 8 },
      sidecar: { status: 'ok', latencyMs: 3 },
    });
  });

  it('GET /api/ready returns 503 when any dependency is down or unconfigured', async () => {
    const app = createApp({
      healthDeps: {
        checkMongo: async () => ({ status: 'ok', latencyMs: 4 }),
        checkQdrant: async () => ({ status: 'unconfigured', latencyMs: 0, error: 'Missing URL' }),
        checkSidecar: async () => ({ status: 'down', latencyMs: 10, error: 'Connection refused' }),
      },
    });

    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.dependencies.mongodb.status).toBe('ok');
    expect(res.body.dependencies.qdrant.status).toBe('unconfigured');
    expect(res.body.dependencies.sidecar.status).toBe('down');
  });
});
