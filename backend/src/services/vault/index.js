import { getEnv } from '../../config/env.js';
import { logger as defaultLogger } from '../../config/logger.js';
import { createMaskingService } from '../masking/maskService.js';
import { createDemaskService } from '../masking/demaskService.js';
import { createAuditEntry } from './audit.js';
import { createVaultCrypto } from './crypto.js';
import { createVaultService } from './vaultService.js';

/**
 * Wire crypto, vault, masking and demasking together.
 * @param {{ masterKey: string, ttlHours: number, logger?: import('pino').Logger, now?: () => Date }} options
 */
export function createVaultStack({ masterKey, ttlHours, logger = defaultLogger, now }) {
  const crypto = createVaultCrypto(masterKey);
  const vault = createVaultService({ crypto, ttlHours, logger, now });
  const { maskText } = createMaskingService({ vault, logger });
  const { demaskText } = createDemaskService({ vault, audit: createAuditEntry, logger });
  return { crypto, vault, maskText, demaskText };
}

let defaultStack;

/**
 * Build the default stack from the validated environment. Call at startup so a bad
 * VAULT_MASTER_KEY fails fast (the error never contains the key).
 */
export function initVault() {
  if (!defaultStack) {
    const env = getEnv();
    defaultStack = createVaultStack({
      masterKey: env.VAULT_MASTER_KEY,
      ttlHours: env.VAULT_TTL_HOURS,
    });
  }
  return defaultStack;
}

/**
 * @param {Parameters<ReturnType<typeof createMaskingService>['maskText']>[0]} input
 */
export function maskText(input) {
  return initVault().maskText(input);
}

/**
 * @param {Parameters<ReturnType<typeof createDemaskService>['demaskText']>[0]} input
 */
export function demaskText(input) {
  return initVault().demaskText(input);
}

/**
 * Read-only vault lookup by HMAC (never inserts).
 * @param {{ sessionId: string, type: string, value: string }} input
 */
export function findExistingPlaceholder(input) {
  return initVault().vault.findExistingPlaceholder(input);
}

/**
 * Encrypt plaintext bound to an ownerId + purpose via AES-256-GCM AAD.
 * @param {{ ownerId: string, purpose: string, plaintext: string }} input
 */
export function encryptOwned(input) {
  return initVault().crypto.encryptOwned(input);
}

/**
 * Decrypt owner-bound AES-256-GCM ciphertext.
 * @param {{ ownerId: string, purpose: string, encrypted: { iv: string, tag: string, ciphertext: string } }} input
 */
export function decryptOwned(input) {
  return initVault().crypto.decryptOwned(input);
}

/**
 * Resolve an existing user-owned session (or 404), or create a new one if sessionId is omitted.
 * @param {{ sessionId?: string | null, userId: string }} input
 */
export function resolveOrCreateSession(input) {
  return initVault().vault.resolveOrCreateSession(input);
}
