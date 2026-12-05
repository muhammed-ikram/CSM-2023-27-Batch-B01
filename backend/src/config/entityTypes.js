/**
 * Entity types produced by the detection sidecar (Phase 1, sidecar/app/detect/models.py).
 * Dictionary types (CLIENT, PROJECT_CODE, PRODUCT, or any admin-defined type) are also allowed
 * as long as they match ENTITY_TYPE_PATTERN.
 */
export const ENTITY_TYPES = Object.freeze([
  'PERSON',
  'ORG',
  'LOCATION',
  'EMAIL',
  'PHONE',
  'AADHAAR',
  'PAN',
  'GSTIN',
  'CREDIT_CARD',
  'IFSC',
  'BANK_ACCOUNT',
  'IP_ADDRESS',
  'API_KEY',
  'EMPLOYEE_ID',
  'AMOUNT',
]);

/** Any type usable in a placeholder: upper-case letters and underscores, starting with a letter. */
export const ENTITY_TYPE_PATTERN = /^[A-Z][A-Z_]*$/;

/**
 * @param {unknown} type
 * @returns {type is string}
 */
export function isValidEntityType(type) {
  return typeof type === 'string' && ENTITY_TYPE_PATTERN.test(type);
}
