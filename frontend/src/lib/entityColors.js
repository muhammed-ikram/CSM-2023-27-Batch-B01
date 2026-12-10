/**
 * Fixed muted colour palette per entity group.
 * Green, amber, and red are strictly reserved for semantic status and never used here.
 */
export const ENTITY_GROUPS = Object.freeze({
  people_org: Object.freeze({
    id: 'people_org',
    label: 'People & Orgs',
    bg: '#eef2ff',
    border: '#c7d2fe',
    text: '#3730a3',
    dot: '#6366f1',
  }),
  project_codes: Object.freeze({
    id: 'project_codes',
    label: 'Project & Product',
    bg: '#f0f9ff',
    border: '#bae6fd',
    text: '#075985',
    dot: '#0284c7',
  }),
  contact: Object.freeze({
    id: 'contact',
    label: 'Contact',
    bg: '#ecfeff',
    border: '#a5f3fc',
    text: '#155e75',
    dot: '#0891b2',
  }),
  money: Object.freeze({
    id: 'money',
    label: 'Money',
    bg: '#f5f3ff',
    border: '#ddd6fe',
    text: '#5b21b6',
    dot: '#7c3aed',
  }),
  ids: Object.freeze({
    id: 'ids',
    label: 'IDs & Financial',
    bg: '#fdf4ff',
    border: '#e9d5ff',
    text: '#86198f',
    dot: '#a21caf',
  }),
  secrets: Object.freeze({
    id: 'secrets',
    label: 'Secrets & Network',
    bg: '#f1f5f9',
    border: '#94a3b8',
    text: '#1e293b',
    dot: '#475569',
  }),
  location: Object.freeze({
    id: 'location',
    label: 'Location',
    bg: '#f5f5f4',
    border: '#d6d3d1',
    text: '#44403c',
    dot: '#78716c',
  }),
  other: Object.freeze({
    id: 'other',
    label: 'Other',
    bg: '#f4f4f5',
    border: '#d4d4d8',
    text: '#3f3f46',
    dot: '#71717a',
  }),
});

export const ENTITY_GROUP_LIST = Object.freeze(Object.values(ENTITY_GROUPS));

const TYPE_TO_GROUP = Object.freeze({
  PERSON: 'people_org',
  ORG: 'people_org',
  CLIENT: 'people_org',
  PROJECT_CODE: 'project_codes',
  PRODUCT: 'project_codes',
  EMAIL: 'contact',
  PHONE: 'contact',
  AMOUNT: 'money',
  AADHAAR: 'ids',
  PAN: 'ids',
  GSTIN: 'ids',
  CREDIT_CARD: 'ids',
  IFSC: 'ids',
  BANK_ACCOUNT: 'ids',
  EMPLOYEE_ID: 'ids',
  API_KEY: 'secrets',
  IP_ADDRESS: 'secrets',
  LOCATION: 'location',
});

/**
 * Map an entity type (e.g. "AADHAAR", "PERSON") to its fixed group id.
 * @param {string | null | undefined} entityType
 * @returns {keyof typeof ENTITY_GROUPS}
 */
export function getEntityGroupId(entityType) {
  if (typeof entityType !== 'string') return 'other';
  const normalized = entityType.trim().toUpperCase();
  return TYPE_TO_GROUP[normalized] || 'other';
}

/**
 * Return the fixed muted colour definition for an entity type.
 * @param {string | null | undefined} entityType
 */
export function getEntityColor(entityType) {
  return ENTITY_GROUPS[getEntityGroupId(entityType)];
}
