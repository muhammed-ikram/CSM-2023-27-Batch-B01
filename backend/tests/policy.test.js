import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { entitiesFor } from '../scripts/lib/entities.js';
import { buildDefaultPolicy } from '../src/config/policyDefaults.js';
import '../src/models/auditLog.js';
import { Policy } from '../src/models/policy.js';
import '../src/models/session.js';
import '../src/models/vaultEntry.js';
import {
  PolicyValidationError,
  UnknownRoleError,
  buildQdrantFilter,
  createPolicyService,
  getClearanceFromPolicy,
  getEntityActionFromPolicy,
  getRetrievalScopeFromPolicy,
} from '../src/services/policy/index.js';
import { findAuditEntries } from '../src/services/vault/audit.js';
import { createVaultStack } from '../src/services/vault/index.js';

const silent = pino({ level: 'silent' });
let db;

beforeAll(async () => {
  db = await startMemoryDb(['Policy', 'Session', 'VaultEntry', 'AuditLog']);
}, 120000);

afterAll(async () => db?.stop());

beforeEach(async () => {
  await db.clear();
  await Policy.create(buildDefaultPolicy('test'));
});

function makeVault() {
  return createVaultStack({
    masterKey: randomBytes(32).toString('base64'),
    ttlHours: 24,
    logger: silent,
  });
}

describe('retrieval scope and Qdrant filter', () => {
  it('computes exact scopes and Qdrant filters for all roles and departments', () => {
    const policy = buildDefaultPolicy();

    const internScope = getRetrievalScopeFromPolicy(
      { role: 'intern', department: 'Engineering' },
      policy
    );
    expect(internScope).toEqual({ maxClassification: 0, departments: ['Engineering', 'all'] });
    expect(buildQdrantFilter(internScope)).toEqual({
      must: [
        { key: 'classification_level', range: { lte: 0 } },
        { key: 'department', match: { any: ['Engineering', 'all'] } },
      ],
    });

    const empScope = getRetrievalScopeFromPolicy({ role: 'employee', department: 'HR' }, policy);
    expect(empScope).toEqual({ maxClassification: 1, departments: ['HR', 'all'] });
    expect(buildQdrantFilter(empScope)).toEqual({
      must: [
        { key: 'classification_level', range: { lte: 1 } },
        { key: 'department', match: { any: ['HR', 'all'] } },
      ],
    });

    const mgrScope = getRetrievalScopeFromPolicy(
      { role: 'manager', department: 'Finance' },
      policy
    );
    expect(mgrScope).toEqual({ maxClassification: 2, departments: ['Finance', 'all'] });
    expect(buildQdrantFilter(mgrScope)).toEqual({
      must: [
        { key: 'classification_level', range: { lte: 2 } },
        { key: 'department', match: { any: ['Finance', 'all'] } },
      ],
    });

    const adminScope = getRetrievalScopeFromPolicy({ role: 'admin', department: 'all' }, policy);
    expect(adminScope).toEqual({ maxClassification: 2, departments: null });
    expect(buildQdrantFilter(adminScope)).toEqual({
      must: [{ key: 'classification_level', range: { lte: 2 } }],
    });
  });

  it('throws UnknownRoleError for unknown roles', () => {
    const policy = buildDefaultPolicy();
    expect(() => getClearanceFromPolicy('guest', policy)).toThrow(UnknownRoleError);
    expect(() =>
      getRetrievalScopeFromPolicy({ role: 'superadmin', department: 'HR' }, policy)
    ).toThrow(UnknownRoleError);
    expect(() => getEntityActionFromPolicy('contractor', 'PERSON', policy)).toThrow(
      UnknownRoleError
    );
  });
});

describe('entity action matrix', () => {
  const EXPECTED_MATRIX = {
    PERSON: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    ORG: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    CLIENT: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    LOCATION: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    PROJECT_CODE: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    PRODUCT: { intern: 'mask', employee: 'reveal', manager: 'reveal', admin: 'reveal' },
    EMAIL: { intern: 'mask', employee: 'mask', manager: 'reveal', admin: 'reveal' },
    PHONE: { intern: 'mask', employee: 'mask', manager: 'reveal', admin: 'reveal' },
    AMOUNT: { intern: 'redact', employee: 'redact', manager: 'reveal', admin: 'reveal' },
    AADHAAR: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    PAN: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    GSTIN: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    CREDIT_CARD: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    BANK_ACCOUNT: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    IFSC: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    EMPLOYEE_ID: { intern: 'redact', employee: 'redact', manager: 'mask', admin: 'reveal' },
    API_KEY: { intern: 'redact', employee: 'redact', manager: 'redact', admin: 'mask' },
    IP_ADDRESS: { intern: 'redact', employee: 'redact', manager: 'redact', admin: 'mask' },
  };

  it('matches the full default role x entity type table and falls back to defaultAction (mask)', () => {
    const policy = buildDefaultPolicy();
    for (const [entityType, expectedByRole] of Object.entries(EXPECTED_MATRIX)) {
      for (const [role, expectedAction] of Object.entries(expectedByRole)) {
        expect(getEntityActionFromPolicy(role, entityType, policy)).toBe(expectedAction);
      }
    }
    for (const role of ['intern', 'employee', 'manager', 'admin']) {
      expect(getEntityActionFromPolicy(role, 'CUSTOM_UNGROUPED', policy)).toBe('mask');
    }
  });
});

describe('createDemaskResolver, cache invalidation, and own-input rule', () => {
  const SAMPLE =
    'Contact Priya Sharma at priya@nimbus.example. PAN: ABCDE1234F. Budget: Rs 18,50,000. Key: sk-live-9999.';
  const PAIRS = [
    ['PERSON', 'Priya Sharma'],
    ['EMAIL', 'priya@nimbus.example'],
    ['PAN', 'ABCDE1234F'],
    ['AMOUNT', 'Rs 18,50,000'],
    ['API_KEY', 'sk-live-9999'],
  ];

  it('produces exact per-role outputs and updates immediately after policy update', async () => {
    const policyService = createPolicyService({ ttlMs: 30_000 });
    const vault = makeVault();
    const { maskedText } = await vault.maskText({
      text: SAMPLE,
      entities: entitiesFor(SAMPLE, PAIRS),
      sessionId: 'sess-matrix',
      origin: 'retrieved',
    });

    const runRole = (role) =>
      vault
        .demaskText({
          text: maskedText,
          sessionId: 'sess-matrix',
          actor: `actor-${role}`,
          resolver: policyService.createDemaskResolver({ role }),
        })
        .then((r) => r.text);

    expect(await runRole('intern')).toBe(
      'Contact <PERSON_1> at <EMAIL_1>. PAN: [REDACTED_PAN]. Budget: [REDACTED_AMOUNT]. Key: [REDACTED_API_KEY].'
    );
    expect(await runRole('employee')).toBe(
      'Contact Priya Sharma at <EMAIL_1>. PAN: [REDACTED_PAN]. Budget: [REDACTED_AMOUNT]. Key: [REDACTED_API_KEY].'
    );
    expect(await runRole('manager')).toBe(
      'Contact Priya Sharma at priya@nimbus.example. PAN: <PAN_1>. Budget: Rs 18,50,000. Key: [REDACTED_API_KEY].'
    );
    expect(await runRole('admin')).toBe(
      'Contact Priya Sharma at priya@nimbus.example. PAN: ABCDE1234F. Budget: Rs 18,50,000. Key: <API_KEY_1>.'
    );

    // Update policy: allow intern to reveal people_orgs and employee to reveal contact
    const current = await policyService.getActivePolicy();
    const next = structuredClone(current);
    next.entityVisibility.people_orgs.intern = 'reveal';
    next.entityVisibility.contact.employee = 'reveal';
    const updated = await policyService.updatePolicy(next, { actorId: 'admin-1' });
    expect(updated.version).toBe(2);

    expect(await runRole('intern')).toBe(
      'Contact Priya Sharma at <EMAIL_1>. PAN: [REDACTED_PAN]. Budget: [REDACTED_AMOUNT]. Key: [REDACTED_API_KEY].'
    );
    expect(await runRole('employee')).toBe(
      'Contact Priya Sharma at priya@nimbus.example. PAN: [REDACTED_PAN]. Budget: [REDACTED_AMOUNT]. Key: [REDACTED_API_KEY].'
    );

    const audits = await findAuditEntries({ action: 'policy.update' });
    expect(audits).toHaveLength(1);
    expect(audits[0].actorId).toBe('admin-1');
    expect(audits[0].meta.changedPaths).toEqual([
      'entityVisibility.contact.employee',
      'entityVisibility.people_orgs.intern',
    ]);
  });

  it('enforces own-input rule for user_input, attachment, and combined [retrieved, user_input]', async () => {
    const policyService = createPolicyService({ ttlMs: 30_000 });
    const vault = makeVault();

    // 1. user_input origin -> revealed for intern even though PAN is redact
    const m1 = await vault.maskText({
      text: 'PAN ABCDE1234F',
      entities: entitiesFor('PAN ABCDE1234F', [['PAN', 'ABCDE1234F']]),
      sessionId: 'own-1',
      origin: 'user_input',
    });
    const r1 = await vault.demaskText({
      text: m1.maskedText,
      sessionId: 'own-1',
      actor: 'intern-1',
      resolver: policyService.createDemaskResolver({ role: 'intern' }),
    });
    expect(r1.text).toBe('PAN ABCDE1234F');

    // 2. attachment origin -> revealed for intern even though API_KEY is redact
    const m2 = await vault.maskText({
      text: 'Key sk-attach-1234',
      entities: entitiesFor('Key sk-attach-1234', [['API_KEY', 'sk-attach-1234']]),
      sessionId: 'own-2',
      origin: 'attachment',
    });
    const r2 = await vault.demaskText({
      text: m2.maskedText,
      sessionId: 'own-2',
      actor: 'intern-1',
      resolver: policyService.createDemaskResolver({ role: 'intern' }),
    });
    expect(r2.text).toBe('Key sk-attach-1234');

    // 3. retrieved only -> follows matrix (redact for intern)
    const m3 = await vault.maskText({
      text: 'PAN ABCDE1234F',
      entities: entitiesFor('PAN ABCDE1234F', [['PAN', 'ABCDE1234F']]),
      sessionId: 'own-3',
      origin: 'retrieved',
    });
    const r3 = await vault.demaskText({
      text: m3.maskedText,
      sessionId: 'own-3',
      actor: 'intern-1',
      resolver: policyService.createDemaskResolver({ role: 'intern' }),
    });
    expect(r3.text).toBe('PAN [REDACTED_PAN]');

    // 4. retrieved first, then also seen in user_input -> origins ['retrieved', 'user_input'] -> revealed
    await vault.maskText({
      text: 'PAN ABCDE1234F',
      entities: entitiesFor('PAN ABCDE1234F', [['PAN', 'ABCDE1234F']]),
      sessionId: 'own-3',
      origin: 'user_input',
    });
    const r4 = await vault.demaskText({
      text: m3.maskedText,
      sessionId: 'own-3',
      actor: 'intern-1',
      resolver: policyService.createDemaskResolver({ role: 'intern' }),
    });
    expect(r4.text).toBe('PAN ABCDE1234F');
  });

  it('refreshes cache after safety TTL expires', async () => {
    let clock = 1_000_000;
    const policyService = createPolicyService({ ttlMs: 30_000, now: () => clock });
    const p1 = await policyService.getActivePolicy();
    expect(p1.version).toBe(1);

    await Policy.updateOne({ key: 'active' }, { $set: { version: 99 } });
    // Still cached before TTL expires
    expect((await policyService.getActivePolicy()).version).toBe(1);

    // Advance past 30s TTL
    clock += 31_000;
    expect((await policyService.getActivePolicy()).version).toBe(99);
  });

  it('rejects invalid policy updates and leaves stored policy untouched', async () => {
    const policyService = createPolicyService({ ttlMs: 30_000 });
    const base = await policyService.getActivePolicy();

    const invalidCases = [
      // missing role
      () => {
        const p = structuredClone(base);
        delete p.roles.intern;
        return p;
      },
      // bad action
      () => {
        const p = structuredClone(base);
        p.entityVisibility.contact.intern = 'allow';
        return p;
      },
      // thresholds out of order
      () => {
        const p = structuredClone(base);
        p.routing.thresholds = { small: 0.7, medium: 0.35 };
        return p;
      },
      // weights not summing to 1
      () => {
        const p = structuredClone(base);
        p.routing.weights = { classifier: 0.7, heuristic: 0.5 };
        return p;
      },
      // unknown group referenced in entityGroups
      () => {
        const p = structuredClone(base);
        p.entityGroups.PERSON = 'nonexistent_group';
        return p;
      },
      // admin clearance lowered
      () => {
        const p = structuredClone(base);
        p.roles.admin.clearance = 1;
        return p;
      },
      // admin scope changed
      () => {
        const p = structuredClone(base);
        p.roles.admin.departmentScope = 'own_plus_all';
        return p;
      },
    ];

    for (const makeBad of invalidCases) {
      await expect(policyService.updatePolicy(makeBad(), { actorId: 'admin-1' })).rejects.toThrow(
        PolicyValidationError
      );
    }

    const after = await policyService.getActivePolicy();
    expect(after.version).toBe(1);
    expect(await findAuditEntries({ action: 'policy.update' })).toHaveLength(0);
  });
});
