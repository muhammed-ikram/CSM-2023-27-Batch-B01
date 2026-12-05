/**
 * Phase 3 manual demo (in-memory MongoDB only):
 * (a) Retrieval filter per role and department
 * (b) Entity action table per role and group
 * (c) Phase 2 sample text masked once (origin: retrieved) and demasked as intern, employee, manager, admin
 * (d) Own-input rule run where PAN has origin user_input
 */
import { randomBytes } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';

const { default: pino } = await import('pino');
const { startMemoryDb } = await import('./lib/memoryDb.js');
const { entitiesFor } = await import('./lib/entities.js');
const { ROLES, buildDefaultPolicy } = await import('../src/config/policyDefaults.js');
const { Policy } = await import('../src/models/policy.js');
await import('../src/models/session.js');
await import('../src/models/vaultEntry.js');
await import('../src/models/auditLog.js');
const {
  buildQdrantFilter,
  createPolicyService,
  getRetrievalScopeFromPolicy,
} = await import('../src/services/policy/index.js');
const { createVaultStack } = await import('../src/services/vault/index.js');

const out = (line = '') => process.stdout.write(`${line}\n`);
const heading = (title) => out(`\n=== ${title} ===`);

const db = await startMemoryDb(['Policy', 'Session', 'VaultEntry', 'AuditLog']);
const defaultPolicy = buildDefaultPolicy('demo');
await Policy.create(defaultPolicy);

const policyService = createPolicyService({ ttlMs: 30_000 });
const vault = createVaultStack({
  masterKey: randomBytes(32).toString('base64'),
  ttlHours: 24,
  logger: pino({ level: 'silent' }),
});

heading('(a) Retrieval scope and Qdrant filter by role & department');
const demoProfiles = [
  { role: 'intern', department: 'Engineering' },
  { role: 'employee', department: 'HR' },
  { role: 'manager', department: 'Finance' },
  { role: 'admin', department: 'all' },
];
for (const profile of demoProfiles) {
  const scope = getRetrievalScopeFromPolicy(profile, defaultPolicy);
  const filter = buildQdrantFilter(scope);
  out(`${profile.role.padEnd(10)} (${profile.department.padEnd(11)}) -> ${JSON.stringify(filter)}`);
}

heading('(b) Entity visibility matrix (group x role)');
out(
  ['group'.padEnd(16), ...ROLES.map((r) => r.padEnd(10))].join(' ')
);
out('-'.repeat(60));
for (const [group, actions] of Object.entries(defaultPolicy.entityVisibility)) {
  out([group.padEnd(16), ...ROLES.map((r) => actions[r].padEnd(10))].join(' '));
}
out(['(default)'.padEnd(16), ...ROLES.map((r) => defaultPolicy.defaultAction[r].padEnd(10))].join(' '));

const SAMPLE =
  'Contact Priya Sharma at priya.sharma@nimbus.example or +91 98765 43210. Her PAN is ABCDE1234F. Project Falcon budget is Rs 18,50,000.';
const PAIRS = [
  ['PERSON', 'Priya Sharma'],
  ['EMAIL', 'priya.sharma@nimbus.example'],
  ['PHONE', '+91 98765 43210'],
  ['PAN', 'ABCDE1234F'],
  ['PROJECT_CODE', 'Falcon'],
  ['AMOUNT', 'Rs 18,50,000'],
];

heading('(c) Phase 2 sample masked once (origin: retrieved), demasked per role');
const maskedRetrieved = await vault.maskText({
  text: SAMPLE,
  entities: entitiesFor(SAMPLE, PAIRS),
  sessionId: 'demo-retrieved',
  origin: 'retrieved',
});
out(`Masked:   ${maskedRetrieved.maskedText}\n`);
for (const role of ROLES) {
  const res = await vault.demaskText({
    text: maskedRetrieved.maskedText,
    sessionId: 'demo-retrieved',
    actor: `demo-${role}`,
    resolver: policyService.createDemaskResolver({ role }),
  });
  out(`${role.padEnd(9)}: ${res.text}`);
}

heading('(d) Own-input rule: PAN ABCDE1234F also supplied by user (origin: user_input)');
// Add user_input origin for PAN in the same session -> origins becomes ['retrieved', 'user_input']
await vault.maskText({
  text: 'ABCDE1234F',
  entities: [{ type: 'PAN', start: 0, end: 10 }],
  sessionId: 'demo-retrieved',
  origin: 'user_input',
});
for (const role of ROLES) {
  const res = await vault.demaskText({
    text: maskedRetrieved.maskedText,
    sessionId: 'demo-retrieved',
    actor: `demo-own-${role}`,
    resolver: policyService.createDemaskResolver({ role }),
  });
  out(`${role.padEnd(9)}: ${res.text}`);
}

await db.stop();
