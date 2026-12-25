/**
 * Client-side policy validation mirroring backend/src/services/policy/schema.js.
 */

export const POLICY_ROLES = Object.freeze(['intern', 'employee', 'manager', 'admin']);
export const POLICY_SCOPES = Object.freeze(['own_plus_all', 'all']);
export const POLICY_ACTIONS = Object.freeze(['reveal', 'mask', 'redact']);

/**
 * Validate a draft policy object before sending PUT /api/admin/policy.
 * @param {Record<string, any> | null | undefined} draft
 * @returns {{ valid: boolean, errors: Record<string, string>, list: Array<{ path: string, message: string }> }}
 */
export function validatePolicyDraft(draft) {
  const list = [];
  const addError = (path, message) => {
    list.push({ path, message });
  };

  if (!draft || typeof draft !== 'object') {
    addError('policy', 'Policy data is missing.');
    return { valid: false, errors: { policy: 'Policy data is missing.' }, list };
  }

  const levels = Array.isArray(draft.classificationLevels) ? draft.classificationLevels : [];
  const levelValues = levels.map((c) => c.level).filter((n) => Number.isInteger(n));
  const levelSet = new Set(levelValues);
  const maxLevel = levelValues.length > 0 ? Math.max(...levelValues) : 2;

  // Role settings
  for (const role of POLICY_ROLES) {
    const cfg = draft.roles?.[role];
    if (!cfg || typeof cfg !== 'object') {
      addError(`roles.${role}`, `Missing settings for role "${role}".`);
      continue;
    }
    if (!Number.isInteger(cfg.clearance) || !levelSet.has(cfg.clearance)) {
      addError(
        `roles.${role}.clearance`,
        `Clearance for role "${role}" must match a defined classification level.`
      );
    }
    if (!POLICY_SCOPES.includes(cfg.departmentScope)) {
      addError(
        `roles.${role}.departmentScope`,
        `Department scope for role "${role}" must be "own_plus_all" or "all".`
      );
    }
  }

  if (draft.roles?.admin && draft.roles.admin.clearance !== maxLevel) {
    addError(
      'roles.admin.clearance',
      'Admin must retain the maximum classification clearance.'
    );
  }
  if (draft.roles?.admin && draft.roles.admin.departmentScope !== 'all') {
    addError('roles.admin.departmentScope', 'Admin must retain departmentScope "all".');
  }

  // Entity visibility matrix
  if (draft.entityVisibility && typeof draft.entityVisibility === 'object') {
    for (const [group, roleMap] of Object.entries(draft.entityVisibility)) {
      for (const role of POLICY_ROLES) {
        const action = roleMap?.[role];
        if (!POLICY_ACTIONS.includes(action)) {
          addError(
            `entityVisibility.${group}.${role}`,
            `Action for ${group} (${role}) must be reveal, mask, or redact.`
          );
        }
      }
    }
  }

  // Default action per role
  for (const role of POLICY_ROLES) {
    const action = draft.defaultAction?.[role];
    if (!POLICY_ACTIONS.includes(action)) {
      addError(
        `defaultAction.${role}`,
        `Default action for ${role} must be reveal, mask, or redact.`
      );
    }
  }

  // Routing weights
  const classifier = Number(draft.routing?.weights?.classifier);
  const heuristic = Number(draft.routing?.weights?.heuristic);
  const weightsAreNumbers =
    Number.isFinite(classifier) &&
    Number.isFinite(heuristic) &&
    classifier >= 0 &&
    classifier <= 1 &&
    heuristic >= 0 &&
    heuristic <= 1;

  if (!weightsAreNumbers) {
    addError('routing.weights', 'Routing weights must be numbers between 0 and 1.');
  } else if (Math.abs(classifier + heuristic - 1) > 1e-6) {
    addError('routing.weights', 'Routing weights must sum to 1.');
  }

  // Routing thresholds
  const small = Number(draft.routing?.thresholds?.small);
  const medium = Number(draft.routing?.thresholds?.medium);
  if (
    !Number.isFinite(small) ||
    !Number.isFinite(medium) ||
    !(small > 0 && small < medium && medium < 1)
  ) {
    addError('routing.thresholds', 'Routing thresholds must satisfy 0 < small < medium < 1.');
  }

  // Sensitivity threshold
  const sens = Number(draft.sensitivity?.threshold);
  if (!Number.isFinite(sens) || sens < 0 || sens > 1) {
    addError('sensitivity.threshold', 'Sensitivity threshold must be a number between 0 and 1.');
  }

  const errors = {};
  for (const item of list) {
    if (!errors[item.path]) {
      errors[item.path] = item.message;
    }
  }

  return {
    valid: list.length === 0,
    errors,
    list,
  };
}
