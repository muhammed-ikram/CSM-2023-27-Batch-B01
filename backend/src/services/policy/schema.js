import { z } from 'zod';
import { ENTITY_TYPE_PATTERN } from '../../config/entityTypes.js';
import { DEPARTMENT_SCOPES, ENTITY_ACTIONS, ROLES } from '../../config/policyDefaults.js';

const actionSchema = z.enum(ENTITY_ACTIONS);
const scopeSchema = z.enum(DEPARTMENT_SCOPES);

const rolePolicySchema = z
  .object({
    clearance: z.number().int(),
    departmentScope: scopeSchema,
  })
  .strict();

const roleActionMapSchema = z
  .object({
    intern: actionSchema,
    employee: actionSchema,
    manager: actionSchema,
    admin: actionSchema,
  })
  .strict();

const tierConfigSchema = z
  .object({
    provider: z.string().trim().min(1),
    id: z.string().trim().min(1),
  })
  .strict();

export const policyUpdateSchema = z
  .object({
    classificationLevels: z
      .array(
        z
          .object({
            level: z.number().int().min(0),
            name: z.string().trim().min(1),
          })
          .strict()
      )
      .min(1),
    departments: z.array(z.string().trim().min(1)).min(2),
    roles: z
      .object({
        intern: rolePolicySchema,
        employee: rolePolicySchema,
        manager: rolePolicySchema,
        admin: rolePolicySchema,
      })
      .strict(),
    entityGroups: z.record(z.string().regex(ENTITY_TYPE_PATTERN), z.string().trim().min(1)),
    entityVisibility: z.record(z.string().trim().min(1), roleActionMapSchema),
    defaultAction: roleActionMapSchema,
    routing: z
      .object({
        weights: z
          .object({
            classifier: z.number().min(0).max(1),
            heuristic: z.number().min(0).max(1),
          })
          .strict(),
        thresholds: z
          .object({
            small: z.number(),
            medium: z.number(),
          })
          .strict(),
      })
      .strict(),
    sensitivity: z
      .object({
        threshold: z.number().min(0).max(1),
      })
      .strict(),
    tiers: z
      .object({
        small: tierConfigSchema,
        medium: tierConfigSchema,
        large: tierConfigSchema,
      })
      .strict(),
  })
  .superRefine((data, ctx) => {
    const levelValues = data.classificationLevels.map((c) => c.level);
    const levelSet = new Set(levelValues);
    if (levelSet.size !== levelValues.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['classificationLevels'],
        message: 'Classification levels must have unique integer values.',
      });
    }

    const maxLevel = Math.max(...levelValues);
    for (const role of ROLES) {
      const roleCfg = data.roles[role];
      if (!levelSet.has(roleCfg.clearance)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['roles', role, 'clearance'],
          message: `Clearance for role "${role}" must match a defined classification level.`,
        });
      }
    }

    if (data.roles.admin.clearance !== maxLevel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['roles', 'admin', 'clearance'],
        message: 'Admin must retain the maximum classification clearance.',
      });
    }

    if (data.roles.admin.departmentScope !== 'all') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['roles', 'admin', 'departmentScope'],
        message: 'Admin must retain departmentScope "all".',
      });
    }

    if (!data.departments.includes('all')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['departments'],
        message: 'Departments must include "all".',
      });
    }

    for (const [entityType, groupName] of Object.entries(data.entityGroups)) {
      if (!Object.prototype.hasOwnProperty.call(data.entityVisibility, groupName)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['entityGroups', entityType],
          message: `Entity group "${groupName}" does not exist in entityVisibility.`,
        });
      }
    }

    const { small, medium } = data.routing.thresholds;
    if (!(small > 0 && small < medium && medium < 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['routing', 'thresholds'],
        message: 'Routing thresholds must satisfy 0 < small < medium < 1.',
      });
    }

    const { classifier, heuristic } = data.routing.weights;
    if (Math.abs(classifier + heuristic - 1) > 1e-6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['routing', 'weights'],
        message: 'Routing weights must sum to 1.',
      });
    }
  });

export const EDITABLE_POLICY_FIELDS = Object.freeze([
  'classificationLevels',
  'departments',
  'roles',
  'entityGroups',
  'entityVisibility',
  'defaultAction',
  'routing',
  'sensitivity',
  'tiers',
]);

/**
 * Strip read-only metadata keys if a caller submits a full GET policy payload back to PUT.
 * @param {unknown} raw
 */
export function stripPolicyMetadata(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw;
  }
  const copy = { ...raw };
  delete copy._id;
  delete copy.key;
  delete copy.version;
  delete copy.updatedAt;
  delete copy.updatedBy;
  return copy;
}
