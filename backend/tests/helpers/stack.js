import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { entitiesFor } from '../../scripts/lib/entities.js';
import { createVaultStack } from '../../src/services/vault/index.js';

export const MODELS = ['Session', 'VaultEntry', 'AuditLog'];

export function randomKey() {
  return randomBytes(32).toString('base64');
}

/**
 * @param {{ key?: string, ttlHours?: number, stream?: import('pino').DestinationStream, now?: () => Date }} [options]
 */
export function makeStack({ key = randomKey(), ttlHours = 24, stream, now } = {}) {
  const logger = stream ? pino({ level: 'trace' }, stream) : pino({ level: 'silent' });
  return { key, ttlHours, ...createVaultStack({ masterKey: key, ttlHours, logger, now }) };
}

export { entitiesFor };
