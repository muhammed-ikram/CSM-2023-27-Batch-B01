import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Connect to MongoDB using Mongoose if MONGODB_URI is configured.
 * @returns {Promise<boolean>} true if connected, false if skipped or failed
 */
export async function connectMongo() {
  const env = getEnv();
  if (!env.MONGODB_URI) {
    logger.warn('MONGODB_URI is not set; skipping MongoDB connection');
    return false;
  }

  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000,
  });
  logger.info('Connected to MongoDB');
  return true;
}

/**
 * Close the Mongoose connection gracefully.
 */
export async function disconnectMongo() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info('Disconnected from MongoDB');
  }
}

/**
 * Check MongoDB connectivity for the readiness endpoint.
 * @returns {Promise<{ status: 'ok' | 'down' | 'unconfigured', latencyMs: number, error?: string }>}
 */
export async function checkMongoHealth() {
  const env = getEnv();
  if (!env.MONGODB_URI) {
    return { status: 'unconfigured', latencyMs: 0, error: 'MONGODB_URI is not configured' };
  }

  const start = performance.now();
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      return {
        status: 'down',
        latencyMs: Math.round(performance.now() - start),
        error: `Mongoose readyState is ${mongoose.connection.readyState}`,
      };
    }
    await mongoose.connection.db.admin().ping();
    return { status: 'ok', latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Math.round(performance.now() - start),
      error: err instanceof Error ? err.message : 'MongoDB ping failed',
    };
  }
}
