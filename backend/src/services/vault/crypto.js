import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { VaultDecryptError, VaultKeyError } from './errors.js';
import { normalizeValue } from './normalize.js';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_SALT = Buffer.alloc(0);
const INFO_ENCRYPTION = 'sentinel-vault/aes-256-gcm/v1';
const INFO_HMAC = 'sentinel-vault/hmac-sha256/v1';
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Validate VAULT_MASTER_KEY and return the raw 32 bytes.
 * Error messages never contain the key or any part of it.
 * @param {unknown} masterKeyB64
 * @returns {Buffer}
 */
export function parseMasterKey(masterKeyB64) {
  if (typeof masterKeyB64 !== 'string' || masterKeyB64.trim() === '') {
    throw new VaultKeyError(
      "VAULT_MASTER_KEY is not set. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\""
    );
  }
  const candidate = masterKeyB64.trim();
  if (candidate.length % 4 !== 0 || !BASE64_PATTERN.test(candidate)) {
    throw new VaultKeyError('VAULT_MASTER_KEY is not valid base64.');
  }
  const raw = Buffer.from(candidate, 'base64');
  if (raw.length !== KEY_BYTES) {
    throw new VaultKeyError(
      `VAULT_MASTER_KEY must decode to exactly ${KEY_BYTES} bytes (got ${raw.length}).`
    );
  }
  return raw;
}

/**
 * @param {Buffer} master
 * @param {string} info
 * @returns {Buffer}
 */
function deriveKey(master, info) {
  return Buffer.from(hkdfSync('sha256', master, HKDF_SALT, info, KEY_BYTES));
}

/**
 * @param {string} sessionId
 * @param {string} placeholder
 */
function buildAad(sessionId, placeholder) {
  return Buffer.from(`${sessionId}\u0000${placeholder}`, 'utf8');
}

/**
 * Create the vault crypto primitives from the master key.
 * @param {string} masterKeyB64
 */
export function createVaultCrypto(masterKeyB64) {
  const master = parseMasterKey(masterKeyB64);
  const encKey = deriveKey(master, INFO_ENCRYPTION);
  const macKey = deriveKey(master, INFO_HMAC);

  return {
    /**
     * AES-256-GCM with a fresh random 12-byte IV; the ciphertext is bound to sessionId and placeholder.
     * @param {{ sessionId: string, placeholder: string, plaintext: string }} input
     * @returns {{ iv: string, tag: string, ciphertext: string }}
     */
    encrypt({ sessionId, placeholder, plaintext }) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', encKey, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(buildAad(sessionId, placeholder));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      };
    },

    /**
     * @param {{ sessionId: string, placeholder: string, valueEncrypted: { iv: string, tag: string, ciphertext: string } }} input
     * @returns {string}
     * @throws {VaultDecryptError} on any authentication or format failure (no details leaked)
     */
    decrypt({ sessionId, placeholder, valueEncrypted }) {
      try {
        const iv = Buffer.from(valueEncrypted.iv, 'base64');
        const tag = Buffer.from(valueEncrypted.tag, 'base64');
        if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('bad length');
        const decipher = createDecipheriv('aes-256-gcm', encKey, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(buildAad(sessionId, placeholder));
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([
          decipher.update(Buffer.from(valueEncrypted.ciphertext, 'base64')),
          decipher.final(),
        ]);
        return plain.toString('utf8');
      } catch {
        throw new VaultDecryptError();
      }
    },

    /**
     * AES-256-GCM bound to an ownerId + purpose via AAD (used for attachments and trace prompts).
     * @param {{ ownerId: string, purpose: string, plaintext: string }} input
     * @returns {{ iv: string, tag: string, ciphertext: string }}
     */
    encryptOwned({ ownerId, purpose, plaintext }) {
      if (typeof ownerId !== 'string' || ownerId.trim() === '') {
        throw new Error('ownerId is required for owner-bound encryption');
      }
      if (typeof purpose !== 'string' || purpose.trim() === '') {
        throw new Error('purpose is required for owner-bound encryption');
      }
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', encKey, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(`owned:${purpose}\u0000${ownerId}`, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      };
    },

    /**
     * Decrypt an owner-bound AES-256-GCM payload. Fails with VaultDecryptError if ownerId or purpose mismatches.
     * @param {{ ownerId: string, purpose: string, encrypted: { iv: string, tag: string, ciphertext: string } }} input
     * @returns {string}
     */
    decryptOwned({ ownerId, purpose, encrypted }) {
      try {
        if (typeof ownerId !== 'string' || ownerId.trim() === '') throw new Error('bad ownerId');
        if (typeof purpose !== 'string' || purpose.trim() === '') throw new Error('bad purpose');
        const iv = Buffer.from(encrypted.iv, 'base64');
        const tag = Buffer.from(encrypted.tag, 'base64');
        if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('bad length');
        const decipher = createDecipheriv('aes-256-gcm', encKey, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(`owned:${purpose}\u0000${ownerId}`, 'utf8'));
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([
          decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
          decipher.final(),
        ]);
        return plain.toString('utf8');
      } catch {
        throw new VaultDecryptError();
      }
    },

    /**
     * HMAC-SHA256 (hex) over type, a NUL separator and the normalized value.
     * @param {string} type
     * @param {string} value
     */
    hmac(type, value) {
      return createHmac('sha256', macKey)
        .update(`${type}\u0000${normalizeValue(type, value)}`, 'utf8')
        .digest('hex');
    },
  };
}
