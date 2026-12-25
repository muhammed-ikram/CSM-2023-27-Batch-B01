/**
 * Pure document access matrix computation derived from active policy.
 * Display helper only — actual access enforcement happens on the server (Qdrant filter).
 */

export const ACCESS_ROLES = Object.freeze(['intern', 'employee', 'manager', 'admin']);

const FALLBACK_LEVEL_NAMES = Object.freeze({
  0: 'Public',
  1: 'Internal',
  2: 'Confidential',
});

/**
 * Resolve classification level name from policy or defaults.
 * @param {number} level
 * @param {Record<string, any> | null | undefined} policy
 * @returns {string}
 */
export function getClassificationLabel(level, policy) {
  const levels = policy?.classificationLevels;
  if (Array.isArray(levels)) {
    const match = levels.find((entry) => entry.level === level);
    if (match?.name) return match.name;
  }
  return FALLBACK_LEVEL_NAMES[level] ?? `Level ${level}`;
}

/**
 * Compute per-role retrieval entitlement for a document's department and classification.
 *
 * @param {{ department: string, classification_level?: number, classification?: number }} doc
 * @param {Record<string, any> | null | undefined} policy
 * @returns {{
 *   department: string,
 *   classificationLevel: number,
 *   classificationName: string,
 *   isCompanyWide: boolean,
 *   rows: Array<{
 *     role: 'intern' | 'employee' | 'manager' | 'admin',
 *     clearance: number,
 *     clearanceName: string,
 *     departmentScope: string,
 *     sameDepartment: { allowed: boolean, reason: string },
 *     otherDepartment: { allowed: boolean, reason: string },
 *   }>
 * }}
 */
export function computeDocumentAccessMatrix(doc, policy) {
  const department = doc?.department || 'all';
  const classificationLevel =
    typeof doc?.classification_level === 'number'
      ? doc.classification_level
      : Number(doc?.classification ?? 0);
  const classificationName = getClassificationLabel(classificationLevel, policy);
  const isCompanyWide = department === 'all';

  const rows = ACCESS_ROLES.map((role) => {
    const roleCfg = policy?.roles?.[role];
    const clearance = typeof roleCfg?.clearance === 'number' ? roleCfg.clearance : -1;
    const departmentScope = roleCfg?.departmentScope || 'own_plus_all';
    const clearanceName =
      clearance >= 0 ? getClassificationLabel(clearance, policy) : 'Unknown';

    const clearanceOk = clearance >= classificationLevel;

    if (!clearanceOk) {
      const reason = `Clearance ${clearanceName} is below ${classificationName}`;
      return {
        role,
        clearance,
        clearanceName,
        departmentScope,
        sameDepartment: { allowed: false, reason },
        otherDepartment: { allowed: false, reason },
      };
    }

    const sameDepartment = {
      allowed: true,
      reason: isCompanyWide
        ? 'Company-wide within clearance'
        : departmentScope === 'all'
          ? 'All-department scope within clearance'
          : 'Same department within clearance',
    };

    let otherDepartment;
    if (isCompanyWide) {
      otherDepartment = {
        allowed: true,
        reason: 'Company-wide within clearance',
      };
    } else if (departmentScope === 'all') {
      otherDepartment = {
        allowed: true,
        reason: 'All-department scope within clearance',
      };
    } else {
      otherDepartment = {
        allowed: false,
        reason: 'Different department',
      };
    }

    return {
      role,
      clearance,
      clearanceName,
      departmentScope,
      sameDepartment,
      otherDepartment,
    };
  });

  return {
    department,
    classificationLevel,
    classificationName,
    isCompanyWide,
    rows,
  };
}
