/**
 * Placeholder format and literal-escaping scheme.
 *
 * Format: <TYPE_N>, e.g. <PERSON_1>, <PROJECT_CODE_2>. TYPE is upper-case letters and underscores
 * starting with a letter; N is a positive integer without leading zeros, counted per type per session.
 *
 * Escaping scheme (reversible, applied to user text that already looks like a placeholder):
 *   The token regex also matches "<" followed by ONE OR MORE backslashes and then TYPE_N>.
 *   - mask:   every literal "<" + (zero or more "\") + TYPE_N> in the input gets one extra
 *             backslash, so "<PERSON_1>" becomes "<\PERSON_1>" and "<\PERSON_1>" becomes
 *             "<\\PERSON_1>". An escaped form never matches the real placeholder pattern.
 *   - demask: in the same single pass, every "<" + (one or more "\") + TYPE_N> loses exactly one
 *             backslash. The user's original literal text comes back unchanged.
 */

const TYPE_SOURCE = '[A-Z][A-Z_]*';
const NUMBER_SOURCE = '[1-9][0-9]*';

/**
 * Create a fresh global token regex (new instance per call, so lastIndex is never shared).
 * Groups: 1 = escape backslashes (empty for a real placeholder), 2 = TYPE, 3 = N.
 * Matches both real placeholders and escaped literals.
 * @returns {RegExp}
 */
export function createTokenRegex() {
  return new RegExp(`<(\\\\*)(${TYPE_SOURCE})_(${NUMBER_SOURCE})>`, 'g');
}

/** The one shared regex for a real (unescaped) placeholder. Use with a fresh copy for global scans. */
export const PLACEHOLDER_REGEX = new RegExp(`^<(${TYPE_SOURCE})_(${NUMBER_SOURCE})>$`);

/**
 * @param {string} type
 * @param {number} n
 */
export function formatPlaceholder(type, n) {
  return `<${type}_${n}>`;
}

/**
 * Parse a real placeholder string.
 * @param {string} placeholder
 * @returns {{ type: string, n: number } | null}
 */
export function parsePlaceholder(placeholder) {
  const m = PLACEHOLDER_REGEX.exec(placeholder);
  return m ? { type: m[1], n: Number(m[2]) } : null;
}

/**
 * Neutralise literal placeholder-looking text by adding one backslash after "<".
 * @param {string} text
 */
export function escapeLiteralPlaceholders(text) {
  return text.replace(createTokenRegex(), (_m, slashes, type, n) => `<\\${slashes}${type}_${n}>`);
}
