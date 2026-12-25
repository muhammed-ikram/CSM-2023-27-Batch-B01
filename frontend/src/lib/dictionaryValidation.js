/**
 * Pure validation and type options for the Admin Company Dictionary page.
 */

export const DICTIONARY_CUSTOM_TYPE_VALUE = '__CUSTOM__';

export const DICTIONARY_TYPE_PATTERN = /^[A-Z][A-Z_]*$/;

export const DICTIONARY_TYPE_OPTIONS = Object.freeze([
  'CLIENT',
  'PROJECT_CODE',
  'PRODUCT',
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

/**
 * Validate dictionary add-form inputs before POST /api/admin/dictionary.
 * @param {{ term: string, selectedType: string, customType?: string }} input
 * @returns {{
 *   valid: boolean,
 *   term: string,
 *   type: string,
 *   errors: { term?: string, type?: string },
 * }}
 */
export function validateDictionaryInput({ term, selectedType, customType = '' }) {
  const trimmedTerm = typeof term === 'string' ? term.trim() : '';
  const resolvedType =
    selectedType === DICTIONARY_CUSTOM_TYPE_VALUE
      ? typeof customType === 'string'
        ? customType.trim()
        : ''
      : typeof selectedType === 'string'
        ? selectedType.trim()
        : '';

  const errors = {};

  if (trimmedTerm.length < 2 || trimmedTerm.length > 100) {
    errors.term = 'Term must be between 2 and 100 characters.';
  }

  if (!resolvedType) {
    errors.type =
      selectedType === DICTIONARY_CUSTOM_TYPE_VALUE
        ? 'Enter a custom type in UPPER_SNAKE_CASE (e.g. INTERNAL_CODE).'
        : 'Select an entity type.';
  } else if (!DICTIONARY_TYPE_PATTERN.test(resolvedType)) {
    errors.type =
      'Type must start with an uppercase letter and contain only A–Z and underscores (e.g. INTERNAL_CODE).';
  }

  return {
    valid: Object.keys(errors).length === 0,
    term: trimmedTerm,
    type: resolvedType,
    errors,
  };
}
