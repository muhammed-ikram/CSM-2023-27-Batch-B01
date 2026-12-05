/**
 * Phase 2 verification: runs against an in-memory MongoDB, prints one PASS/FAIL line per check,
 * exits non-zero if anything fails. Never touches MONGODB_URI.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.VAULT_MASTER_KEY = randomBytes(32).toString('base64');

const { default: mongoose } = await import('mongoose');
const { default: pino } = await import('pino');
const { startMemoryDb } = await import('./lib/memoryDb.js');
const { entitiesFor } = await import('./lib/entities.js');
const { loadEnv } = await import('../src/config/env.js');
const { createVaultStack } = await import('../src/services/vault/index.js');
const { parseMasterKey } = await import('../src/services/vault/crypto.js');
const { createVaultCrypto } = await import('../src/services/vault/crypto.js');
const { VaultKeyError, VaultDecryptError, DemaskPolicyError } =
  await import('../src/services/vault/errors.js');
const { AuditLog } = await import('../src/models/auditLog.js');
const { findAuditEntries } = await import('../src/services/vault/audit.js');
const { createTokenRegex } = await import('../src/services/masking/placeholder.js');

await import('../src/models/session.js');
await import('../src/models/vaultEntry.js');

const silent = pino({ level: 'silent' });
const newKey = () => randomBytes(32).toString('base64');
const TTL_HOURS = loadEnv({ NODE_ENV: 'test', VAULT_TTL_HOURS: '12' }).VAULT_TTL_HOURS;
const makeStack = (extra = {}) =>
  createVaultStack({ masterKey: newKey(), ttlHours: TTL_HOURS, logger: silent, ...extra });

const db = await startMemoryDb(['Session', 'VaultEntry', 'AuditLog']);
const raw = (name) => mongoose.connection.collection(name);
const restore = (stack, text, sessionId) =>
  stack
    .demaskText({ text, sessionId, actor: 'verify', unsafeRestoreAll: true })
    .then((r) => r.text);

let failures = 0;
async function check(name, fn) {
  await db.clear();
  try {
    await fn();
    process.stdout.write(`PASS  ${name}\n`);
  } catch (err) {
    failures += 1;
    process.stdout.write(
      `FAIL  ${name}\n      ${String(err.message).split('\n').slice(0, 4).join('\n      ')}\n`
    );
  }
}

const maskOne = (stack, sessionId, type, value, origin = 'user_input') =>
  stack
    .maskText({
      text: value,
      entities: [{ type, start: 0, end: Array.from(value).length }],
      sessionId,
      origin,
    })
    .then((r) => r.maskedText);

await check('1. Round trip (adjacent, start/end, repeated, emoji, non-Latin)', async () => {
  const s = makeStack();
  const cases = [
    'Priya Sharma priya@nimbus.example',
    '😀 Priya Sharma 😀 and Priya Sharma 🎉',
    'प्रिया शर्मा ने 北京 में Müller से मिला',
    '+919876543210ABCDE1234F',
  ];
  const pairsByCase = [
    [
      ['PERSON', 'Priya Sharma'],
      ['EMAIL', 'priya@nimbus.example'],
    ],
    [
      ['PERSON', 'Priya Sharma'],
      ['PERSON', 'Priya Sharma'],
    ],
    [
      ['PERSON', 'प्रिया शर्मा'],
      ['LOCATION', '北京'],
      ['PERSON', 'Müller'],
    ],
    [
      ['PHONE', '+919876543210'],
      ['PAN', 'ABCDE1234F'],
    ],
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const sessionId = `rt-${i}`;
    const entities = entitiesFor(cases[i], pairsByCase[i]);
    const { maskedText } = await s.maskText({
      text: cases[i],
      entities,
      sessionId,
      origin: 'user_input',
    });
    assert.notEqual(maskedText, cases[i]);
    assert.equal(await restore(s, maskedText, sessionId), cases[i]);
  }
  const t = 'Priya Sharma';
  const m = await s.maskText({
    text: t,
    entities: entitiesFor(t, [['PERSON', t]]),
    sessionId: 'edge',
    origin: 'user_input',
  });
  assert.equal(m.maskedText, '<PERSON_1>');
  assert.equal(await restore(s, '<PERSON_1>', 'edge'), t);
});

await check(
  '2. Placeholder assignment (same/different/per-type/new session/normalization)',
  async () => {
    const s = makeStack();
    assert.equal(await maskOne(s, 'A', 'PERSON', 'Priya Sharma'), '<PERSON_1>');
    assert.equal(await maskOne(s, 'A', 'PERSON', 'Priya Sharma'), '<PERSON_1>');
    assert.equal(await maskOne(s, 'A', 'PERSON', 'Rahul Verma'), '<PERSON_2>');
    assert.equal(await maskOne(s, 'A', 'ORG', 'Nimbus'), '<ORG_1>');
    assert.equal(await maskOne(s, 'B', 'PERSON', 'Rahul Verma'), '<PERSON_1>');
    const p = await maskOne(s, 'N', 'PHONE', '+91 98765 43210');
    assert.equal(await maskOne(s, 'N', 'PHONE', '+91-98765-43210'), p);
    assert.equal(await maskOne(s, 'N', 'PHONE', '+919876543210'), p);
    assert.equal(
      await maskOne(s, 'N2', 'PERSON', 'Priya Sharma'),
      await maskOne(s, 'N2', 'PERSON', 'PRIYA  sharma')
    );
  }
);

await check(
  '3. Concurrency (20 same value -> 1 entry; 20 distinct -> unique gap-free)',
  async () => {
    const s = makeStack();
    const same = await Promise.all(
      Array.from({ length: 20 }, () => maskOne(s, 'C', 'PERSON', 'Priya Sharma'))
    );
    assert.equal(new Set(same).size, 1);
    assert.equal(await raw('vault_entries').countDocuments({ sessionId: 'C' }), 1);
    const distinct = await Promise.all(
      Array.from({ length: 20 }, (_, i) => maskOne(s, 'D', 'EMAIL', `user${i}@nimbus.example`))
    );
    const nums = distinct.map((p) => Number(/_(\d+)>/.exec(p)[1])).sort((a, b) => a - b);
    assert.deepEqual(
      nums,
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
    assert.equal(await raw('vault_entries').countDocuments({ sessionId: 'D' }), 20);
  }
);

await check(
  '4. Encryption (IV/ciphertext differ, tamper, wrong key, moved ciphertext)',
  async () => {
    const key = newKey();
    const c = createVaultCrypto(key);
    const args = { sessionId: 's1', placeholder: '<PERSON_1>', plaintext: 'Priya Sharma' };
    const a = c.encrypt(args);
    const b = c.encrypt(args);
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.ciphertext, b.ciphertext);
    const dec = (ve, over = {}, crypto = c) =>
      crypto.decrypt({ sessionId: 's1', placeholder: '<PERSON_1>', valueEncrypted: ve, ...over });
    assert.equal(dec(a), 'Priya Sharma');
    const flip = (x) => {
      const buf = Buffer.from(x, 'base64');
      buf[0] ^= 1;
      return buf.toString('base64');
    };
    assert.throws(() => dec({ ...a, ciphertext: flip(a.ciphertext) }), VaultDecryptError);
    assert.throws(() => dec({ ...a, tag: flip(a.tag) }), VaultDecryptError);
    assert.throws(() => dec(a, {}, createVaultCrypto(newKey())), VaultDecryptError);
    assert.throws(() => dec(a, { placeholder: '<PERSON_2>' }), VaultDecryptError);
    assert.throws(() => dec(a, { sessionId: 's2' }), VaultDecryptError);
  }
);

await check('5. No plaintext at rest (vault_entries, sessions, audit_logs)', async () => {
  const s = makeStack();
  const secrets = ['Zebra Quartz Person', 'zq.person@nimbus.example', 'ZQ-4455-8899'];
  const text = `${secrets[0]} ${secrets[1]} ${secrets[2]}`;
  const m = await s.maskText({
    text,
    entities: entitiesFor(text, [
      ['PERSON', secrets[0]],
      ['EMAIL', secrets[1]],
      ['BANK_ACCOUNT', secrets[2]],
    ]),
    sessionId: 'R',
    origin: 'user_input',
  });
  assert.equal(await restore(s, m.maskedText, 'R'), text);
  for (const name of ['vault_entries', 'sessions', 'audit_logs']) {
    const docs = await raw(name).find({}).toArray();
    assert.ok(docs.length > 0, `${name} has documents`);
    const dump = JSON.stringify(docs);
    for (const v of [...secrets, 'Zebra', 'Quartz', 'zq.person', '4455', '8899']) {
      assert.ok(!dump.includes(v), `${name} contains plaintext fragment`);
    }
  }
});

await check(
  '6. TTL index (expireAfterSeconds 0) and expiresAt = createdAt + VAULT_TTL_HOURS',
  async () => {
    const s = makeStack();
    await maskOne(s, 'T', 'PERSON', 'Priya Sharma');
    const idx = (await raw('vault_entries').indexes()).find((i) => i.key.expiresAt === 1);
    assert.ok(idx, 'TTL index missing');
    assert.equal(idx.expireAfterSeconds, 0);
    const e = await raw('vault_entries').findOne({ sessionId: 'T' });
    assert.equal(TTL_HOURS, 12);
    assert.equal(e.expiresAt.getTime() - e.createdAt.getTime(), TTL_HOURS * 3600 * 1000);
  }
);

await check('7. Audit (one entry on reveal, none otherwise, update/delete throw)', async () => {
  const s = makeStack();
  await maskOne(s, 'U', 'PERSON', 'Priya Sharma');
  await s.demaskText({
    text: '<PERSON_1> <PERSON_1>',
    sessionId: 'U',
    actor: 'user-1',
    resolver: () => 'reveal',
  });
  let entries = await findAuditEntries({ sessionId: 'U' });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, 'vault.decrypt');
  assert.equal(entries[0].actorId, 'user-1');
  assert.deepEqual(entries[0].meta.placeholders, ['<PERSON_1>']);
  assert.ok(!JSON.stringify(entries).includes('Priya'));
  await s.demaskText({
    text: '<PERSON_1>',
    sessionId: 'U',
    actor: 'user-1',
    resolver: () => 'mask',
  });
  await s.demaskText({
    text: '<PERSON_1>',
    sessionId: 'U',
    actor: 'user-1',
    resolver: () => 'redact',
  });
  assert.equal((await findAuditEntries({ sessionId: 'U' })).length, 1);
  for (const op of [
    () => AuditLog.updateOne({}, { $set: { actorId: 'x' } }),
    () => AuditLog.updateMany({}, { $set: { actorId: 'x' } }),
    () => AuditLog.findOneAndUpdate({}, { $set: { actorId: 'x' } }),
    () => AuditLog.deleteOne({}),
    () => AuditLog.deleteMany({}),
    () => AuditLog.findOneAndDelete({}),
    () => AuditLog.replaceOne({}, { actorId: 'x', action: 'y' }),
  ]) {
    await assert.rejects(Promise.resolve().then(op), /append-only/);
  }
  entries = await findAuditEntries({ sessionId: 'U' });
  assert.equal(entries.length, 1);
});

await check(
  '8. Resolver (reveal/mask/redact mixed, unknown untouched, no resolver throws)',
  async () => {
    const s = makeStack();
    const text = 'Priya Sharma, priya@nimbus.example, ABCDE1234F';
    const m = await s.maskText({
      text,
      entities: entitiesFor(text, [
        ['PERSON', 'Priya Sharma'],
        ['EMAIL', 'priya@nimbus.example'],
        ['PAN', 'ABCDE1234F'],
      ]),
      sessionId: 'V',
      origin: 'user_input',
    });
    const out = await s.demaskText({
      text: `${m.maskedText} <PERSON_7>`,
      sessionId: 'V',
      actor: 'u',
      resolver: ({ type }) => ({ PERSON: 'reveal', EMAIL: 'mask', PAN: 'redact' })[type],
    });
    assert.equal(out.text, 'Priya Sharma, <EMAIL_1>, [REDACTED_PAN] <PERSON_7>');
    await assert.rejects(
      s.demaskText({ text: m.maskedText, sessionId: 'V', actor: 'u' }),
      DemaskPolicyError
    );
    await assert.rejects(
      s.demaskText({ text: m.maskedText, sessionId: 'V', actor: 'u', unsafeRestoreAll: 'true' }),
      DemaskPolicyError
    );
  }
);

await check('9. Session isolation', async () => {
  const s = makeStack();
  await maskOne(s, 'SA', 'PERSON', 'Alice Alpha');
  await maskOne(s, 'SB', 'PERSON', 'Bob Beta');
  assert.equal(await restore(s, '<PERSON_1>', 'SA'), 'Alice Alpha');
  assert.equal(await restore(s, '<PERSON_1>', 'SB'), 'Bob Beta');
  assert.equal(await restore(s, '<PERSON_1> <PERSON_2>', 'SC'), '<PERSON_1> <PERSON_2>');
  assert.equal(await restore(s, '<PERSON_2>', 'SA'), '<PERSON_2>');
});

await check('10. Origins set stored ($addToSet) and passed to resolver', async () => {
  const s = makeStack();
  await maskOne(s, 'OR', 'PERSON', 'Priya Sharma', 'attachment');
  await maskOne(s, 'OR', 'EMAIL', 'priya@nimbus.example', 'retrieved');
  await maskOne(s, 'OR', 'EMAIL', 'priya@nimbus.example', 'user_input');
  await maskOne(s, 'OR', 'EMAIL', 'priya@nimbus.example', 'retrieved');
  assert.deepEqual(
    (await raw('vault_entries').findOne({ placeholder: '<PERSON_1>' })).origins,
    ['attachment']
  );
  assert.deepEqual(
    (await raw('vault_entries').findOne({ placeholder: '<EMAIL_1>' })).origins,
    ['retrieved', 'user_input']
  );
  const seen = [];
  await s.demaskText({
    text: '<PERSON_1> <EMAIL_1>',
    sessionId: 'OR',
    actor: 'u',
    resolver: (i) => {
      seen.push(i);
      return 'mask';
    },
  });
  assert.deepEqual(seen, [
    { placeholder: '<PERSON_1>', type: 'PERSON', origins: ['attachment'] },
    { placeholder: '<EMAIL_1>', type: 'EMAIL', origins: ['retrieved', 'user_input'] },
  ]);
});

await check('11. Placeholder-like input round-trips and never reveals a vault value', async () => {
  const s = makeStack();
  await maskOne(s, 'PL', 'PERSON', 'Priya Sharma');
  for (const literal of [
    '<PERSON_1>',
    '<\\PERSON_1>',
    '<\\\\PERSON_1> <EMAIL_9>',
    'x<PERSON_1>y',
  ]) {
    const text = `${literal} and Priya Sharma`;
    const start = Array.from(literal).length + 5;
    const m = await s.maskText({
      text,
      entities: [{ type: 'PERSON', start, end: Array.from(text).length }],
      sessionId: 'PL',
      origin: 'user_input',
    });
    const real = [...m.maskedText.matchAll(createTokenRegex())]
      .filter((x) => x[1] === '')
      .map((x) => x[0]);
    assert.deepEqual(real, ['<PERSON_1>'], 'only the genuine placeholder is real');
    assert.equal(await restore(s, m.maskedText, 'PL'), text);
  }
  const lone = await s.maskText({
    text: '<PERSON_1>',
    entities: [],
    sessionId: 'PL',
    origin: 'user_input',
  });
  assert.equal(lone.maskedText, '<\\PERSON_1>');
  assert.equal(await restore(s, lone.maskedText, 'PL'), '<PERSON_1>');
});

await check(
  '12. Master key validation (missing / non-base64 / wrong length; key not leaked)',
  async () => {
    const bad = [
      undefined,
      '',
      'not base64 at all!!!',
      Buffer.alloc(16, 1).toString('base64'),
      Buffer.alloc(48, 1).toString('base64'),
    ];
    for (const key of bad) {
      let err;
      try {
        createVaultStack({ masterKey: key, ttlHours: 24, logger: silent });
      } catch (e) {
        err = e;
      }
      assert.ok(err instanceof VaultKeyError, 'rejected with VaultKeyError');
      if (key) assert.ok(!err.message.includes(key), 'message must not contain the key');
    }
    assert.equal(parseMasterKey(newKey()).length, 32);
  }
);

await check('13. Log safety (no plaintext, key, IV, tag in logger output)', async () => {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _e, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  const key = newKey();
  const s = createVaultStack({
    masterKey: key,
    ttlHours: 24,
    logger: pino({ level: 'trace' }, stream),
  });
  const text = 'Contact Zebra Quartz at zq@nimbus.example, PAN QWERT9876Z';
  const m = await s.maskText({
    text,
    entities: entitiesFor(text, [
      ['PERSON', 'Zebra Quartz'],
      ['EMAIL', 'zq@nimbus.example'],
      ['PAN', 'QWERT9876Z'],
    ]),
    sessionId: 'LG',
    origin: 'user_input',
  });
  await restore(s, m.maskedText, 'LG');
  await s.demaskText({ text: m.maskedText, sessionId: 'LG', actor: 'u', resolver: () => 'redact' });
  const logs = chunks.join('');
  assert.ok(logs.length > 0, 'logger produced output');
  const e = await raw('vault_entries').findOne({ sessionId: 'LG', placeholder: '<PERSON_1>' });
  for (const v of [
    'Zebra',
    'Quartz',
    'zq@nimbus',
    'QWERT9876Z',
    key,
    e.valueEncrypted.iv,
    e.valueEncrypted.tag,
    e.valueEncrypted.ciphertext,
    e.valueHmac,
  ]) {
    assert.ok(!logs.includes(v), 'sensitive fragment found in logs');
  }
});

await db.stop();
process.stdout.write(
  failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
