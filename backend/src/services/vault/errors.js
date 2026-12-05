/**
 * Vault errors. Messages are fixed strings and never include keys, values, IVs or tags.
 */
export class VaultError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

export class VaultKeyError extends VaultError {
  /** @param {string} message */
  constructor(message) {
    super('VAULT_KEY_INVALID', message);
    this.name = 'VaultKeyError';
  }
}

export class VaultDecryptError extends VaultError {
  constructor() {
    super('VAULT_DECRYPT_FAILED', 'Vault value failed authentication and could not be decrypted');
    this.name = 'VaultDecryptError';
  }
}

export class MaskingInputError extends VaultError {
  /** @param {string} message */
  constructor(message) {
    super('MASKING_INPUT_INVALID', message);
    this.name = 'MaskingInputError';
  }
}

export class DemaskPolicyError extends VaultError {
  /** @param {string} message */
  constructor(message) {
    super('DEMASK_POLICY_INVALID', message);
    this.name = 'DemaskPolicyError';
  }
}
