import { describe, expect, it } from 'vitest';
import { computeDocumentAccessMatrix } from '../lib/accessMatrix';

const DEFAULT_POLICY = {
  classificationLevels: [
    { level: 0, name: 'Public' },
    { level: 1, name: 'Internal' },
    { level: 2, name: 'Confidential' },
  ],
  roles: {
    intern: { clearance: 0, departmentScope: 'own_plus_all' },
    employee: { clearance: 1, departmentScope: 'own_plus_all' },
    manager: { clearance: 2, departmentScope: 'own_plus_all' },
    admin: { clearance: 2, departmentScope: 'all' },
  },
};

/**
 * Independent entitlement oracle written directly from PROJECT_SPEC.md section 4:
 * - Intern: max Public (0), own dept + 'all'
 * - Employee: max Internal (1), own dept + 'all'
 * - Manager: max Confidential (2), own dept + 'all'
 * - Admin: max Confidential (2), all departments
 */
function specOracle({ role, sameDept, docDept, docClass }) {
  const maxClass = { intern: 0, employee: 1, manager: 2, admin: 2 }[role];
  if (docClass > maxClass) return false;
  if (role === 'admin') return true;
  if (docDept === 'all') return true;
  return sameDept;
}

describe('computeDocumentAccessMatrix (all role x department x classification combinations)', () => {
  const departments = ['HR', 'Finance', 'Engineering', 'Sales', 'all'];
  const classifications = [0, 1, 2];
  const roles = ['intern', 'employee', 'manager', 'admin'];

  it('matches PROJECT_SPEC.md section 4 across all 60 combinations', () => {
    for (const department of departments) {
      for (const classification_level of classifications) {
        const matrix = computeDocumentAccessMatrix(
          { department, classification_level },
          DEFAULT_POLICY
        );
        expect(matrix.isCompanyWide).toBe(department === 'all');
        expect(matrix.rows).toHaveLength(4);

        for (const role of roles) {
          const row = matrix.rows.find((r) => r.role === role);
          expect(row).toBeDefined();

          const expectedSame = specOracle({
            role,
            sameDept: true,
            docDept: department,
            docClass: classification_level,
          });
          const expectedOther = specOracle({
            role,
            sameDept: false,
            docDept: department,
            docClass: classification_level,
          });

          expect(row.sameDepartment.allowed).toBe(expectedSame);
          expect(row.otherDepartment.allowed).toBe(expectedOther);
          expect(row.sameDepartment.reason.length).toBeGreaterThan(0);
          expect(row.otherDepartment.reason.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('includes clear human-readable reasons for clearance and department denials', () => {
    const matrix = computeDocumentAccessMatrix(
      { department: 'Finance', classification_level: 2 },
      DEFAULT_POLICY
    );
    const employee = matrix.rows.find((r) => r.role === 'employee');
    const manager = matrix.rows.find((r) => r.role === 'manager');

    expect(employee.sameDepartment.allowed).toBe(false);
    expect(employee.sameDepartment.reason).toContain('Clearance Internal is below Confidential');
    expect(manager.sameDepartment.allowed).toBe(true);
    expect(manager.otherDepartment.allowed).toBe(false);
    expect(manager.otherDepartment.reason).toBe('Different department');
  });
});
