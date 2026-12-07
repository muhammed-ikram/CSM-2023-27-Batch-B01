/**
 * Sensitivity severities for detected entities and retrieved document chunks.
 * Combined with noisy-OR: 1 - product(1 - severity_i), capped at 1.
 */

export const ENTITY_SEVERITY = Object.freeze({
  // Secrets and government/bank IDs and payment cards
  API_KEY: 0.8,
  AADHAAR: 0.8,
  PAN: 0.8,
  GSTIN: 0.8,
  CREDIT_CARD: 0.8,
  BANK_ACCOUNT: 0.8,
  IFSC: 0.8,
  EMPLOYEE_ID: 0.8,

  // Network identifiers
  IP_ADDRESS: 0.5,

  // Financial amounts
  AMOUNT: 0.4,

  // Contact details
  EMAIL: 0.25,
  PHONE: 0.25,

  // Names, organizations, projects, products, locations
  PERSON: 0.15,
  ORG: 0.15,
  CLIENT: 0.15,
  PROJECT_CODE: 0.15,
  PRODUCT: 0.15,
  LOCATION: 0.15,
});

export const DEFAULT_ENTITY_SEVERITY = 0.15;

export const CLASSIFICATION_SEVERITY = Object.freeze({
  0: 0.0, // Public
  1: 0.2, // Internal
  2: 0.75, // Confidential
});
