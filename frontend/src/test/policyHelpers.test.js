import { describe, expect, it } from 'vitest';
import { diffPolicies } from '../lib/policyDiff';
import { validatePolicyDraft } from '../lib/policyValidation';

function makePolicy() {
  return {
    version: 1,
    classificationLevels: [
      { level: 0, name: 'Public' },
      { level: 1, name: 'Internal' },
      { level: 2, name: 'Confidential' },
    ],
    departments: ['HR', 'Finance', 'Engineering', 'Sales', 'all'],
    roles: {
      intern: { clearance: 0, departmentScope: 'own_plus_all' },
      employee: { clearance: 1, departmentScope: 'own_plus_all' },
      manager: { clearance: 2, departmentScope: 'own_plus_all' },
      admin: { clearance: 2, departmentScope: 'all' },
    },
    entityGroups: {
      PERSON: 'people_orgs',
      AMOUNT: 'money',
    },
    entityVisibility: {
      people_orgs: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
      money: { intern: 'redact', employee: 'redact', manager: 'reveal', admin: 'reveal' },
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
    sensitivity: { threshold: 0.7 },
    tiers: {
      small: { provider: 'hfspace', id: 'qwen2.5:1.5b' },
      medium: { provider: 'gemini', id: 'gemini-3.5-flash-lite' },
      large: { provider: 'gemini', id: 'gemini-3.7-flash' },
    },
  };
}

describe('policyValidation', () => {
  it('accepts a valid default policy', () => {
    const res = validatePolicyDraft(makePolicy());
    expect(res.valid).toBe(true);
    expect(res.list).toHaveLength(0);
  });

  it('rejects reducing admin clearance or department scope', () => {
    const p = makePolicy();
    p.roles.admin.clearance = 1;
    p.roles.admin.departmentScope = 'own_plus_all';
    const res = validatePolicyDraft(p);
    expect(res.valid).toBe(false);
    expect(res.errors['roles.admin.clearance']).toMatch(/maximum classification/i);
    expect(res.errors['roles.admin.departmentScope']).toMatch(/all/i);
  });

  it('rejects invalid routing thresholds (must satisfy 0 < small < medium < 1)', () => {
    const p1 = makePolicy();
    p1.routing.thresholds = { small: 0.7, medium: 0.5 };
    expect(validatePolicyDraft(p1).errors['routing.thresholds']).toBeDefined();

    const p2 = makePolicy();
    p2.routing.thresholds = { small: 0, medium: 0.5 };
    expect(validatePolicyDraft(p2).errors['routing.thresholds']).toBeDefined();

    const p3 = makePolicy();
    p3.routing.thresholds = { small: 0.3, medium: 1 };
    expect(validatePolicyDraft(p3).errors['routing.thresholds']).toBeDefined();
  });

  it('rejects weights that do not sum to 1 and out-of-range sensitivity threshold', () => {
    const p = makePolicy();
    p.routing.weights = { classifier: 0.7, heuristic: 0.5 };
    p.sensitivity.threshold = 1.2;
    const res = validatePolicyDraft(p);
    expect(res.valid).toBe(false);
    expect(res.errors['routing.weights']).toMatch(/sum to 1/i);
    expect(res.errors['sensitivity.threshold']).toMatch(/between 0 and 1/i);
  });
});

describe('policyDiff', () => {
  it('returns empty array when nothing changed', () => {
    expect(diffPolicies(makePolicy(), makePolicy())).toEqual([]);
  });

  it('describes role, visibility, default action, routing, and sensitivity changes in plain words', () => {
    const before = makePolicy();
    const after = makePolicy();
    after.roles.intern.clearance = 1;
    after.entityVisibility.people_orgs.intern = 'reveal';
    after.defaultAction.employee = 'redact';
    after.routing.weights = { classifier: 0.7, heuristic: 0.3 };
    after.routing.thresholds.small = 0.4;
    after.sensitivity.threshold = 0.65;

    const changes = diffPolicies(before, after);
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c]));

    expect(byPath['roles.intern.clearance']).toMatchObject({
      oldValue: 'Public',
      newValue: 'Internal',
    });
    expect(byPath['entityVisibility.people_orgs.intern']).toMatchObject({
      oldValue: 'Mask',
      newValue: 'Reveal',
    });
    expect(byPath['defaultAction.employee']).toMatchObject({
      oldValue: 'Mask',
      newValue: 'Redact',
    });
    expect(byPath['routing.weights.classifier']).toMatchObject({
      oldValue: '0.6',
      newValue: '0.7',
    });
    expect(byPath['routing.thresholds.small']).toMatchObject({
      oldValue: '0.35',
      newValue: '0.4',
    });
    expect(byPath['sensitivity.threshold']).toMatchObject({
      oldValue: '0.7',
      newValue: '0.65',
    });
  });
});
