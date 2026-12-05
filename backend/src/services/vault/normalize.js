/**
 * Value normalization used ONLY for the HMAC lookup key (never for what is stored encrypted).
 *
 * Common to every type: Unicode NFC, trim, collapse internal whitespace runs to one space.
 *
 * Per-type rules:
 *   NUMBER-LIKE  PHONE, AADHAAR, CREDIT_CARD, BANK_ACCOUNT
 *                -> additionally strip all spaces and hyphens ("+91 98765-43210" == "+9198765 43210").
 *                   No lowercasing needed (digits). A leading "+" is kept, so "+91..." and "91..."
 *                   are deliberately different values.
 *   CASE-SENSITIVE  API_KEY
 *                -> whitespace rules only; "AbC" and "abc" are different secrets.
 *   TEXT         everything else: PERSON, ORG, LOCATION, EMAIL, PAN, GSTIN, IFSC, IP_ADDRESS,
 *                EMPLOYEE_ID, AMOUNT, and all dictionary types (CLIENT, PROJECT_CODE, PRODUCT, ...)
 *                -> additionally lowercased, so "Priya Sharma" == "priya  sharma" == "PRIYA SHARMA".
 *                   (Dictionary matching is case-insensitive, so lowercasing keeps it consistent.)
 */

const NUMBER_LIKE = new Set(['PHONE', 'AADHAAR', 'CREDIT_CARD', 'BANK_ACCOUNT']);
const CASE_SENSITIVE = new Set(['API_KEY']);

/**
 * @param {string} type
 * @param {string} value
 * @returns {string}
 */
export function normalizeValue(type, value) {
  let v = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (NUMBER_LIKE.has(type)) {
    return v.replace(/[\s-]/gu, '');
  }
  if (!CASE_SENSITIVE.has(type)) {
    v = v.toLowerCase();
  }
  return v;
}
