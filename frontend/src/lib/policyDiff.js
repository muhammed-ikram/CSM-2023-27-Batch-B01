/**
 * Pure policy diffing helper producing human-readable change descriptions
 * for the Policy review dialog before PUT /api/admin/policy.
 */

import { getClassificationLabel } from './accessMatrix';
import { POLICY_ROLES } from './policyValidation';

export const POLICY_GROUP_LABELS = Object.freeze({
  people_orgs: 'People, Organizations & Clients',
  project_codes: 'Project Codes & Products',
  contact: 'Email & Phone',
  money: 'Salary & Money Amounts',
  ids: 'Government & Bank IDs',
  secrets: 'Secrets & Network',
});

const ROLE_LABELS = Object.freeze({
  intern: 'Intern',
  employee: 'Employee',
  manager: 'Manager',
  admin: 'Admin',
});

const SCOPE_LABELS = Object.freeze({
  own_plus_all: 'Own department + company-wide',
  all: 'All departments',
});

const ACTION_LABELS = Object.freeze({
  reveal: 'Reveal',
  mask: 'Mask',
  redact: 'Redact',
});

function formatRoleLabel(role) {
  return ROLE_LABELS[role] || role;
}

function formatGroupLabel(group) {
  return POLICY_GROUP_LABELS[group] || group;
}

function formatActionLabel(action) {
  return ACTION_LABELS[action] || String(action);
}

function formatScopeLabel(scope) {
  return SCOPE_LABELS[scope] || String(scope);
}

function formatNum(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return String(value);
  return Number(value.toFixed(4)).toString();
}

/**
 * Compute human-readable changes between the saved policy and the edited draft.
 * @param {Record<string, any> | null | undefined} original
 * @param {Record<string, any> | null | undefined} draft
 * @returns {Array<{ path: string, section: string, label: string, oldValue: string, newValue: string }>}
 */
export function diffPolicies(original, draft) {
  if (!original || !draft) return [];
  const changes = [];

  // 1. Role clearance & department scope
  for (const role of POLICY_ROLES) {
    const oldRole = original.roles?.[role];
    const newRole = draft.roles?.[role];
    if (!oldRole || !newRole) continue;

    if (oldRole.clearance !== newRole.clearance) {
      changes.push({
        path: `roles.${role}.clearance`,
        section: 'Role settings',
        label: `${formatRoleLabel(role)} clearance`,
        oldValue: getClassificationLabel(oldRole.clearance, original),
        newValue: getClassificationLabel(newRole.clearance, draft),
      });
    }
    if (oldRole.departmentScope !== newRole.departmentScope) {
      changes.push({
        path: `roles.${role}.departmentScope`,
        section: 'Role settings',
        label: `${formatRoleLabel(role)} department scope`,
        oldValue: formatScopeLabel(oldRole.departmentScope),
        newValue: formatScopeLabel(newRole.departmentScope),
      });
    }
  }

  // 2. Entity visibility matrix
  const groupNames = Array.from(
    new Set([
      ...Object.keys(original.entityVisibility || {}),
      ...Object.keys(draft.entityVisibility || {}),
    ])
  );
  for (const group of groupNames) {
    for (const role of POLICY_ROLES) {
      const oldAct = original.entityVisibility?.[group]?.[role];
      const newAct = draft.entityVisibility?.[group]?.[role];
      if (oldAct !== newAct) {
        changes.push({
          path: `entityVisibility.${group}.${role}`,
          section: 'Entity visibility',
          label: `${formatGroupLabel(group)} (${formatRoleLabel(role)})`,
          oldValue: formatActionLabel(oldAct),
          newValue: formatActionLabel(newAct),
        });
      }
    }
  }

  // 3. Default action per role
  for (const role of POLICY_ROLES) {
    const oldDef = original.defaultAction?.[role];
    const newDef = draft.defaultAction?.[role];
    if (oldDef !== newDef) {
      changes.push({
        path: `defaultAction.${role}`,
        section: 'Entity visibility',
        label: `Default action (${formatRoleLabel(role)})`,
        oldValue: formatActionLabel(oldDef),
        newValue: formatActionLabel(newDef),
      });
    }
  }

  // 4. Routing weights & thresholds
  const oldW = original.routing?.weights || {};
  const newW = draft.routing?.weights || {};
  if (Math.abs((oldW.classifier ?? 0) - (newW.classifier ?? 0)) > 1e-6) {
    changes.push({
      path: 'routing.weights.classifier',
      section: 'Routing',
      label: 'Classifier blend weight',
      oldValue: formatNum(oldW.classifier),
      newValue: formatNum(newW.classifier),
    });
  }
  if (Math.abs((oldW.heuristic ?? 0) - (newW.heuristic ?? 0)) > 1e-6) {
    changes.push({
      path: 'routing.weights.heuristic',
      section: 'Routing',
      label: 'Heuristic blend weight',
      oldValue: formatNum(oldW.heuristic),
      newValue: formatNum(newW.heuristic),
    });
  }

  const oldT = original.routing?.thresholds || {};
  const newT = draft.routing?.thresholds || {};
  if (Math.abs((oldT.small ?? 0) - (newT.small ?? 0)) > 1e-6) {
    changes.push({
      path: 'routing.thresholds.small',
      section: 'Routing',
      label: 'Small tier threshold',
      oldValue: formatNum(oldT.small),
      newValue: formatNum(newT.small),
    });
  }
  if (Math.abs((oldT.medium ?? 0) - (newT.medium ?? 0)) > 1e-6) {
    changes.push({
      path: 'routing.thresholds.medium',
      section: 'Routing',
      label: 'Medium tier threshold',
      oldValue: formatNum(oldT.medium),
      newValue: formatNum(newT.medium),
    });
  }

  // 5. Sensitivity threshold
  const oldSens = original.sensitivity?.threshold;
  const newSens = draft.sensitivity?.threshold;
  if (Math.abs((oldSens ?? 0) - (newSens ?? 0)) > 1e-6) {
    changes.push({
      path: 'sensitivity.threshold',
      section: 'Routing',
      label: 'Sensitivity threshold',
      oldValue: formatNum(oldSens),
      newValue: formatNum(newSens),
    });
  }

  return changes;
}
