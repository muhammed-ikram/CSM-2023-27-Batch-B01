import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROLES = Object.freeze(['intern', 'employee', 'manager', 'admin']);
export const USER_DEPARTMENTS = Object.freeze(['HR', 'Finance', 'Engineering', 'Sales']);
export const DEPARTMENTS = Object.freeze(['HR', 'Finance', 'Engineering', 'Sales', 'all']);
export const DEPARTMENT_SCOPES = Object.freeze(['own_plus_all', 'all']);
export const ENTITY_ACTIONS = Object.freeze(['reveal', 'mask', 'redact']);

export const CLASSIFICATION_LEVELS = Object.freeze([
  Object.freeze({ level: 0, name: 'Public' }),
  Object.freeze({ level: 1, name: 'Internal' }),
  Object.freeze({ level: 2, name: 'Confidential' }),
]);

const modelsPath = fileURLToPath(new URL('./models.json', import.meta.url));

/**
 * Load tier provider and model id defaults from config/models.json.
 * Prices remain in models.json only and are intentionally excluded from policy documents.
 */
export function loadDefaultTiers() {
  const raw = JSON.parse(readFileSync(modelsPath, 'utf8'));
  const tiers = {};
  for (const tierName of ['small', 'medium', 'large']) {
    const cfg = raw.tiers?.[tierName];
    if (!cfg || typeof cfg.provider !== 'string' || typeof cfg.id !== 'string') {
      throw new Error(`Invalid tier configuration for "${tierName}" in config/models.json`);
    }
    tiers[tierName] = { provider: cfg.provider, id: cfg.id };
  }
  return tiers;
}

/**
 * Build a fresh deep copy of the default active policy (from PROJECT_SPEC.md section 4).
 * @param {string} [updatedBy]
 */
export function buildDefaultPolicy(updatedBy = 'system') {
  return {
    key: 'active',
    version: 1,
    updatedAt: new Date(),
    updatedBy,
    classificationLevels: CLASSIFICATION_LEVELS.map((c) => ({ ...c })),
    departments: [...DEPARTMENTS],
    roles: {
      intern: { clearance: 0, departmentScope: 'own_plus_all' },
      employee: { clearance: 1, departmentScope: 'own_plus_all' },
      manager: { clearance: 2, departmentScope: 'own_plus_all' },
      admin: { clearance: 2, departmentScope: 'all' },
    },
    entityGroups: {
      PERSON: 'people_orgs',
      ORG: 'people_orgs',
      CLIENT: 'people_orgs',
      LOCATION: 'people_orgs',
      PROJECT_CODE: 'project_codes',
      PRODUCT: 'project_codes',
      EMAIL: 'contact',
      PHONE: 'contact',
      AMOUNT: 'money',
      AADHAAR: 'ids',
      PAN: 'ids',
      GSTIN: 'ids',
      CREDIT_CARD: 'ids',
      BANK_ACCOUNT: 'ids',
      IFSC: 'ids',
      EMPLOYEE_ID: 'ids',
      API_KEY: 'secrets',
      IP_ADDRESS: 'secrets',
    },
    entityVisibility: {
      people_orgs: {
        intern: 'mask',
        employee: 'reveal',
        manager: 'reveal',
        admin: 'reveal',
      },
      project_codes: {
        intern: 'mask',
        employee: 'reveal',
        manager: 'reveal',
        admin: 'reveal',
      },
      contact: {
        intern: 'mask',
        employee: 'mask',
        manager: 'reveal',
        admin: 'reveal',
      },
      money: {
        intern: 'redact',
        employee: 'redact',
        manager: 'reveal',
        admin: 'reveal',
      },
      ids: {
        intern: 'redact',
        employee: 'redact',
        manager: 'mask',
        admin: 'reveal',
      },
      secrets: {
        intern: 'redact',
        employee: 'redact',
        manager: 'redact',
        admin: 'mask',
      },
    },
    defaultAction: {
      intern: 'mask',
      employee: 'mask',
      manager: 'mask',
      admin: 'mask',
    },
    routing: {
      weights: { classifier: 0.6, heuristic: 0.4 },
      thresholds: { small: 0.35, medium: 0.7 },
    },
    sensitivity: {
      threshold: 0.7,
    },
    tiers: loadDefaultTiers(),
  };
}
