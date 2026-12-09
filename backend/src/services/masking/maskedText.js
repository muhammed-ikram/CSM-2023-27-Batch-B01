const MASKED_BRAND = Symbol('sentinel.MaskedText');

/**
 * Structural wrapper for text that has passed through the masking service.
 * `build_prompt` ONLY accepts `MaskedText` instances, making the fail-closed
 * guarantee structural rather than a naming convention.
 */
export class MaskedText {
  #value;

  /**
   * @param {string} value
   * @param {symbol} token
   */
  constructor(value, token) {
    if (token !== MASKED_BRAND) {
      throw new TypeError(
        'MaskedText can only be constructed by the masking service.'
      );
    }
    if (typeof value !== 'string') {
      throw new TypeError('MaskedText value must be a string.');
    }
    this.#value = value;
    Object.freeze(this);
  }

  /** @returns {string} */
  toString() {
    return this.#value;
  }

  /** @returns {string} */
  valueOf() {
    return this.#value;
  }

  /** @returns {number} */
  get length() {
    return this.#value.length;
  }
}

/**
 * Internal factory used exclusively by the masking service.
 * @param {string} value
 * @returns {MaskedText}
 */
export function _createMaskedText(value) {
  return new MaskedText(value, MASKED_BRAND);
}

/**
 * Check whether `val` is a genuine `MaskedText` instance created by the masking service.
 * @param {unknown} val
 * @returns {val is MaskedText}
 */
export function isMaskedText(val) {
  return val instanceof MaskedText;
}

/**
 * Unwrap a `MaskedText` instance to its underlying string. Throws a TypeError on raw strings
 * or any other value so unmasked text can never enter prompt construction.
 * @param {unknown} val
 * @returns {string}
 */
export function unwrapMaskedText(val) {
  if (!(val instanceof MaskedText)) {
    throw new TypeError(
      'Prompt construction requires MaskedText produced by the masking service; raw strings are forbidden.'
    );
  }
  return val.toString();
}
