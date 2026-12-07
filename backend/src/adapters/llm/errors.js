/**
 * Typed LLM adapter errors.
 * Error messages must NEVER contain prompt text, model responses, or API keys.
 */

export class AdapterError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, statusCode?: number, provider?: string, tier?: string }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'AdapterError';
    this.code = meta.code || 'ADAPTER_ERROR';
    this.statusCode = meta.statusCode || 502;
    this.provider = meta.provider || 'unknown';
    this.tier = meta.tier || 'unknown';
  }
}

export class AdapterTimeoutError extends AdapterError {
  /**
   * @param {string} message
   * @param {{ provider?: string, tier?: string }} [meta]
   */
  constructor(message, meta = {}) {
    super(message, { ...meta, code: 'ADAPTER_TIMEOUT', statusCode: 504 });
    this.name = 'AdapterTimeoutError';
  }
}

export class AdapterRateLimitError extends AdapterError {
  /**
   * @param {string} message
   * @param {{ provider?: string, tier?: string }} [meta]
   */
  constructor(message, meta = {}) {
    super(message, { ...meta, code: 'ADAPTER_RATE_LIMIT', statusCode: 429 });
    this.name = 'AdapterRateLimitError';
  }
}

export class AdapterAuthError extends AdapterError {
  /**
   * @param {string} message
   * @param {{ provider?: string, tier?: string }} [meta]
   */
  constructor(message, meta = {}) {
    super(message, { ...meta, code: 'ADAPTER_AUTH_ERROR', statusCode: 401 });
    this.name = 'AdapterAuthError';
  }
}
