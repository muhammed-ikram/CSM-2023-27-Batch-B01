/**
 * Phase 2 manual demo: mask a sample, show the stored (encrypted) vault document,
 * then demask with a restrictive and a permissive resolver. Uses an in-memory MongoDB only.
 */
import { randomBytes } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';

const { default: mongoose } = await import('mongoose');
const { default: pino } = await import('pino');
const { startMemoryDb } = await import('./lib/memoryDb.js');
const { entitiesFor } = await import('./lib/entities.js');
const { createVaultStack } = await import('../src/services/vault/index.js');
const { findAuditEntries } = await import('../src/services/vault/audit.js');
await import('../src/models/session.js');
await import('../src/models/vaultEntry.js');
await import('../src/models/auditLog.js');

const out = (line = '') => process.stdout.write(`${line}\n`);
const heading = (t) => out(`\n=== ${t} ===`);

const db = await startMemoryDb(['Session', 'VaultEntry', 'AuditLog']);
const stack = createVaultStack({
  masterKey: randomBytes(32).toString('base64'),
  ttlHours: 24,
  logger: pino({ level: 'silent' }),
});

const SAMPLE =
  'Contact Priya Sharma at priya.sharma@nimbus.example or +91 98765 43210. Her PAN is ABCDE1234F. Project Falcon budget is Rs 18,50,000.';
const sessionId = 'demo-session';
const entities = entitiesFor(SAMPLE, [
  ['PERSON', 'Priya Sharma'],
  ['EMAIL', 'priya.sharma@nimbus.example'],
  ['PHONE', '+91 98765 43210'],
  ['PAN', 'ABCDE1234F'],
  ['PROJECT_CODE', 'Falcon'],
  ['AMOUNT', 'Rs 18,50,000'],
]);

heading('Original text');
out(SAMPLE);

const { maskedText, placeholders } = await stack.maskText({
  text: SAMPLE,
  entities,
  sessionId,
  origin: 'user_input',
});

heading('Masked text');
out(maskedText);

heading('Placeholder table');
out(['placeholder'.padEnd(20), 'type'.padEnd(14), 'origin'.padEnd(12), 'span'].join(' '));
for (const p of placeholders) {
  out(
    [
      p.placeholder.padEnd(20),
      p.type.padEnd(14),
      p.origin.padEnd(12),
      `[${p.start}, ${p.end})`,
    ].join(' ')
  );
}

heading('One raw vault_entries document (as stored)');
const doc = await mongoose.connection
  .collection('vault_entries')
  .findOne({ placeholder: '<PERSON_1>' });
out(JSON.stringify(doc, null, 2));

// Example resolvers (Phase 3 will plug the real policy in here).
const restrictive = ({ type, origins }) =>
  origins.includes('user_input') && type === 'PERSON'
    ? 'reveal'
    : type === 'AMOUNT'
      ? 'mask'
      : 'redact';
const permissive = ({ type }) => (type === 'PAN' ? 'redact' : 'reveal');

const a = await stack.demaskText({
  text: maskedText,
  sessionId,
  actor: 'demo-restricted-user',
  resolver: restrictive,
});
const b = await stack.demaskText({
  text: maskedText,
  sessionId,
  actor: 'demo-privileged-user',
  resolver: permissive,
});

heading('Demasked: restrictive resolver (reveal PERSON, mask AMOUNT, redact the rest)');
out(a.text);
heading('Demasked: permissive resolver (reveal all except PAN, which is redacted)');
out(b.text);

heading('Audit log entries');
for (const e of await findAuditEntries({ sessionId })) {
  out(
    JSON.stringify({
      at: e.at,
      actorId: e.actorId,
      action: e.action,
      sessionId: e.sessionId,
      meta: e.meta,
    })
  );
}

await db.stop();
