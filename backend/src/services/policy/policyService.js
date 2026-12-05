import { getEnv } from '../../config/env.js';
import { ROLES } from '../../config/policyDefaults.js';
import { Policy } from '../../models/policy.js';
import { createAuditEntry } from '../vault/audit.js';
import { EDITABLE_POLICY_FIELDS, policyUpdateSchema, stripPolicyMetadata } from './schema.js';

export class PolicyError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [statusCode]
   */
  constructor(code, message, statusCode = 500) {
    super(message);
    this.name = 'PolicyError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class UnknownRoleError extends PolicyError {
  /** @param {unknown} role */
  constructor(role) {
    super('UNKNOWN_ROLE', `Unknown role: ${String(role)}`, 400);
    this.name = 'UnknownRoleError';
  }
}

export class PolicyValidationError extends PolicyError {
  /**
   * @param {string} message
   * @param {Array<{ path: string, message: string }>} [issues]
   */
  constructor(message, issues = []) {
    super('POLICY_VALIDATION_ERROR', message, 400);
    this.name = 'PolicyValidationError';
    this.issues = issues;
  }
}

/**
 * Remove Mongoose _id from a lean policy document.
 * @param {Record<string, unknown>} doc
 */
function sanitizePolicy(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  void _id;
  return rest;
}

/**
 * Validate a role identifier against known roles and (optionally) a policy object.
 * Throws UnknownRoleError; never falls back to a permissive default.
 * @param {unknown} role
 * @param {Record<string, any>} [policy]
 */
export function assertValidRole(role, policy) {
  if (typeof role !== 'string' || !ROLES.includes(role)) {
    throw new UnknownRoleError(role);
  }
  if (policy && (!policy.roles || !Object.prototype.hasOwnProperty.call(policy.roles, role))) {
    throw new UnknownRoleError(role);
  }
}

/**
 * Return the integer classification clearance for a role.
 * @param {string} role
 * @param {Record<string, any>} policy
 * @returns {number}
 */
export function getClearance(role, policy) {
  assertValidRole(role, policy);
  return policy.roles[role].clearance;
}

/**
 * Compute retrieval scope { maxClassification, departments } for a user.
 * departments is null when departmentScope is 'all', otherwise [department, 'all'] (or ['all']).
 * @param {{ role: string, department: string }} user
 * @param {Record<string, any>} policy
 * @returns {{ maxClassification: number, departments: string[] | null }}
 */
export function getRetrievalScope({ role, department }, policy) {
  assertValidRole(role, policy);
  const roleCfg = policy.roles[role];
  if (roleCfg.departmentScope === 'all') {
    return {
      maxClassification: roleCfg.clearance,
      departments: null,
    };
  }
  if (typeof department !== 'string' || department.trim() === '') {
    throw new PolicyError('INVALID_DEPARTMENT', 'User department is required for scoped roles', 400);
  }
  const departments = department === 'all' ? ['all'] : [department, 'all'];
  return {
    maxClassification: roleCfg.clearance,
    departments,
  };
}

/**
 * Build a Qdrant filter object from a retrieval scope. Pure function, no network.
 * @param {{ maxClassification: number, departments: string[] | null }} scope
 */
export function buildQdrantFilter(scope) {
  if (!scope || !Number.isInteger(scope.maxClassification)) {
    throw new PolicyError('INVALID_SCOPE', 'Retrieval scope requires an integer maxClassification', 400);
  }
  const must = [
    {
      key: 'classification_level',
      range: { lte: scope.maxClassification },
    },
  ];
  if (scope.departments !== null) {
    if (!Array.isArray(scope.departments) || scope.departments.length === 0) {
      throw new PolicyError('INVALID_SCOPE', 'Scoped departments must be a non-empty array', 400);
    }
    must.push({
      key: 'department',
      match: { any: [...scope.departments] },
    });
  }
  return { must };
}

/**
 * Look up the demask action ('reveal' | 'mask' | 'redact') for a role and entity type.
 * Falls back to defaultAction[role] (fail-closed 'mask') when the entity type has no group.
 * Throws UnknownRoleError on unknown role.
 * @param {string} role
 * @param {string} entityType
 * @param {Record<string, any>} policy
 * @returns {'reveal' | 'mask' | 'redact'}
 */
export function getEntityAction(role, entityType, policy) {
  assertValidRole(role, policy);
  const group = policy.entityGroups?.[entityType];
  if (group && policy.entityVisibility?.[group]?.[role]) {
    return policy.entityVisibility[group][role];
  }
  return policy.defaultAction?.[role] ?? 'mask';
}

/**
 * Return the names of classification levels readable at or below the given clearance.
 * @param {number} clearance
 * @param {Record<string, any>} policy
 * @returns {string[]}
 */
export function getReadableClassificationNames(clearance, policy) {
  return [...(policy.classificationLevels || [])]
    .filter((c) => c.level <= clearance)
    .sort((a, b) => a.level - b.level)
    .map((c) => c.name);
}

/**
 * Compute sorted list of dot-paths that differ between two plain values.
 * @param {unknown} before
 * @param {unknown} after
 * @param {string} [prefix]
 * @returns {string[]}
 */
export function computeChangedPaths(before, after, prefix = '') {
  if (before === after) return [];
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObj(before) && isObj(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const paths = [];
    for (const key of keys) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      paths.push(...computeChangedPaths(before[key], after[key], nextPrefix));
    }
    return paths.sort();
  }
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return [];
  }
  return prefix ? [prefix] : [];
}

/**
 * Validate a policy update payload using zod.
 * @param {unknown} payload
 */
export function validatePolicyUpdate(payload) {
  const cleaned = stripPolicyMetadata(payload);
  const parsed = policyUpdateSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    const summary = issues.map((i) => `${i.path || 'policy'}: ${i.message}`).join('; ');
    throw new PolicyValidationError(`Invalid policy update: ${summary}`, issues);
  }
  return parsed.data;
}

/**
 * Create a policy service instance with an in-memory TTL cache and immediate invalidation on update.
 * @param {{ ttlMs?: number, now?: () => number, audit?: typeof createAuditEntry }} [options]
 */
export function createPolicyService(options = {}) {
  const getTtlMs = () =>
    typeof options.ttlMs === 'number'
      ? options.ttlMs
      : getEnv().POLICY_CACHE_TTL_SECONDS * 1000;
  const now = options.now || (() => Date.now());
  const audit = options.audit || createAuditEntry;

  let cachedPolicy = null;
  let cachedAt = 0;

  function invalidatePolicyCache() {
    cachedPolicy = null;
    cachedAt = 0;
  }

  /**
   * Load the active policy from memory cache or MongoDB.
   * Throws PolicyError('ACTIVE_POLICY_NOT_FOUND') if no active policy exists in the database.
   */
  async function getActivePolicy() {
    const ts = now();
    if (cachedPolicy && ts - cachedAt < getTtlMs()) {
      return cachedPolicy;
    }
    const doc = await Policy.findOne({ key: 'active' }).lean();
    if (!doc) {
      throw new PolicyError(
        'ACTIVE_POLICY_NOT_FOUND',
        'No active policy document found. Run the seed script first.',
        500
      );
    }
    cachedPolicy = sanitizePolicy(doc);
    cachedAt = ts;
    return cachedPolicy;
  }

  /**
   * Validate and persist an update to the active policy, incrementing version and writing an audit log.
   * Invalid updates throw PolicyValidationError and modify nothing.
   * @param {unknown} payload
   * @param {{ actorId: string }} context
   */
  async function updatePolicy(payload, { actorId }) {
    const validated = validatePolicyUpdate(payload);
    const current = await Policy.findOne({ key: 'active' }).lean();
    if (!current) {
      throw new PolicyError(
        'ACTIVE_POLICY_NOT_FOUND',
        'No active policy document found. Run the seed script first.',
        500
      );
    }

    const beforeEditable = {};
    for (const field of EDITABLE_POLICY_FIELDS) {
      beforeEditable[field] = current[field];
    }
    const changedPaths = computeChangedPaths(beforeEditable, validated);

    const updated = await Policy.findOneAndUpdate(
      { key: 'active' },
      {
        $set: {
          ...validated,
          updatedAt: new Date(now()),
          updatedBy: actorId,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', lean: true }
    );

    const sanitized = sanitizePolicy(updated);
    invalidatePolicyCache();

    await audit({
      actorId,
      action: 'policy.update',
      meta: {
        version: sanitized.version,
        changedPaths,
      },
    });

    return sanitized;
  }

  /**
   * Create a demaskText resolver for a given role.
   * Own-input rule: if origins includes 'user_input' or 'attachment', always reveal for every role.
   * Otherwise returns the active policy action for the role and entity type.
   * Throws UnknownRoleError immediately if role is unknown.
   * @param {{ role: string, policy?: Record<string, any> }} params
   */
  function createDemaskResolver({ role, policy }) {
    assertValidRole(role, policy);
    return async ({ type, origins }) => {
      if (
        Array.isArray(origins) &&
        (origins.includes('user_input') || origins.includes('attachment'))
      ) {
        return 'reveal';
      }
      const activePolicy = policy || (await getActivePolicy());
      return getEntityAction(role, type, activePolicy);
    };
  }

  return {
    getActivePolicy,
    updatePolicy,
    invalidatePolicyCache,
    getClearance: async (role) => getClearance(role, await getActivePolicy()),
    getRetrievalScope: async (user) => getRetrievalScope(user, await getActivePolicy()),
    buildQdrantFilter,
    getEntityAction: async (role, entityType) =>
      getEntityAction(role, entityType, await getActivePolicy()),
    createDemaskResolver,
  };
}
