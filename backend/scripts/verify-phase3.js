/**
 * Phase 3 verification: runs against an in-memory MongoDB, prints one PASS/FAIL line per check,
 * exits non-zero if anything fails. Never touches MONGODB_URI.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.VAULT_MASTER_KEY = randomBytes(32).toString('base64');

const { default: jwt } = await import('jsonwebtoken');
const { default: pino } = await import('pino');
const { default: request } = await import('supertest');
const { startMemoryDb } = await import('./lib/memoryDb.js');
const { entitiesFor } = await import('./lib/entities.js');
const { createApp } = await import('../src/app.js');
const { loadEnv } = await import('../src/config/env.js');
const { buildDefaultPolicy } = await import('../src/config/policyDefaults.js');
const { User } = await import('../src/models/user.js');
const { Policy } = await import('../src/models/policy.js');
await import('../src/models/dictionaryTerm.js');
await import('../src/models/auditLog.js');
await import('../src/models/session.js');
await import('../src/models/vaultEntry.js');
const {
  UnknownRoleError,
  buildQdrantFilter,
  createPolicyService,
  getEntityActionFromPolicy,
  getRetrievalScopeFromPolicy,
} = await import('../src/services/policy/index.js');
const { getActiveDictionaryTerms } = await import('../src/services/dictionary/dictionaryService.js');
const { DEV_DEFAULT_SEED_PASSWORD, SeedError, seedDatabase } =
  await import('../src/services/seed/seedService.js');
const { findAuditEntries } = await import('../src/services/vault/audit.js');
const { createVaultStack } = await import('../src/services/vault/index.js');

const silent = pino({ level: 'silent' });
const JWT_SECRET = 'verify-phase3-jwt-secret-at-least-32-chars!!';

function makeEnv(overrides = {}) {
  return loadEnv({
    NODE_ENV: 'test',
    JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    BCRYPT_ROUNDS: '4',
    LOGIN_RATE_LIMIT_MAX: '10',
    LOGIN_RATE_LIMIT_WINDOW_MINUTES: '15',
    CLIENT_ORIGIN: 'https://sentinel.vercel.app',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

function makeApp(envOverrides = {}, loggerOverride = silent) {
  const env = makeEnv(envOverrides);
  const policyService = createPolicyService({ ttlMs: 30_000 });
  const app = createApp({ env, policyService, logger: loggerOverride });
  return { app, env, policyService };
}

const db = await startMemoryDb([
  'User',
  'Policy',
  'DictionaryTerm',
  'AuditLog',
  'Session',
  'VaultEntry',
]);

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

async function seedDefault() {
  await seedDatabase({ env: makeEnv(), logger: silent });
}

async function login(app, email, password = DEV_DEFAULT_SEED_PASSWORD) {
  return request(app).post('/api/auth/login').send({ email, password });
}

await check('1. Login success + identical 401 for wrong password and unknown email', async () => {
  await seedDefault();
  const { app } = makeApp();
  const ok = await login(app, 'admin@nimbus.example');
  assert.equal(ok.status, 200);
  assert.equal(typeof ok.body.token, 'string');
  assert.equal(ok.body.user.email, 'admin@nimbus.example');
  assert.equal(ok.body.user.role, 'admin');

  const wrong = await request(app)
    .post('/api/auth/login')
    .set('X-Request-Id', 'same-req-id')
    .send({ email: 'admin@nimbus.example', password: 'WrongPassword!' });
  const unknown = await request(app)
    .post('/api/auth/login')
    .set('X-Request-Id', 'same-req-id')
    .send({ email: 'doesnotexist@nimbus.example', password: DEV_DEFAULT_SEED_PASSWORD });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
});

await check('2. passwordHash never exposed; same password has distinct hashes', async () => {
  await seedDefault();
  const { app } = makeApp();
  const ok = await login(app, 'intern.eng@nimbus.example');
  assert.ok(!JSON.stringify(ok.body).includes('passwordHash'));
  const decoded = jwt.decode(ok.body.token, { complete: true });
  assert.ok(!JSON.stringify(decoded).includes('passwordHash'));
  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${ok.body.token}`);
  assert.equal(me.status, 200);
  assert.ok(!JSON.stringify(me.body).includes('passwordHash'));
  const users = await User.find({}).select('+passwordHash').lean();
  assert.equal(new Set(users.map((u) => u.passwordHash)).size, users.length);
});

await check(
  '3. Tokens rejected (expired, tampered, alg:none, wrong secret, deactivated, deleted)',
  async () => {
    await seedDefault();
    const { app, env } = makeApp();
    const ok = await login(app, 'employee.eng@nimbus.example');
    const token = ok.body.token;
    const uid = ok.body.user.id;

    const expired = jwt.sign({}, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: uid,
      expiresIn: -5,
    });
    const parts = token.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}ZZ`;
    const algNone = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: uid })).toString('base64url')}.`;
    const wrongSecret = jwt.sign({}, 'another-secret-that-is-also-32-chars!!', {
      algorithm: 'HS256',
      subject: uid,
      expiresIn: '1h',
    });

    for (const bad of [expired, tampered, algNone, wrongSecret]) {
      const r = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${bad}`);
      assert.equal(r.status, 401);
    }

    await User.updateOne({ _id: uid }, { $set: { active: false } });
    assert.equal(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status,
      401
    );
    await User.deleteOne({ _id: uid });
    assert.equal(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status,
      401
    );
  }
);

await check('4. Route matrix (401 unauth, 403 non-admin on admin routes, 200 admin)', async () => {
  await seedDefault();
  const { app } = makeApp();
  const tokens = {};
  for (const [role, email] of [
    ['intern', 'intern.eng@nimbus.example'],
    ['employee', 'employee.eng@nimbus.example'],
    ['manager', 'manager.eng@nimbus.example'],
    ['admin', 'admin@nimbus.example'],
  ]) {
    tokens[role] = (await login(app, email)).body.token;
  }

  assert.equal((await request(app).get('/api/auth/me')).status, 401);
  for (const role of ['intern', 'employee', 'manager', 'admin']) {
    assert.equal(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokens[role]}`)).status,
      200
    );
  }

  const basePolicy = (
    await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${tokens.admin}`)
  ).body.policy;

  const adminRoutes = [
    (t) => request(app).get('/api/admin/policy').set(t ? { Authorization: `Bearer ${t}` } : {}),
    (t) =>
      request(app)
        .put('/api/admin/policy')
        .set(t ? { Authorization: `Bearer ${t}` } : {})
        .send(basePolicy),
    (t) => request(app).get('/api/admin/dictionary').set(t ? { Authorization: `Bearer ${t}` } : {}),
    (t) =>
      request(app)
        .post('/api/admin/dictionary')
        .set(t ? { Authorization: `Bearer ${t}` } : {})
        .send({ term: 'Project Atlas', type: 'PROJECT_CODE' }),
  ];

  for (const call of adminRoutes) {
    assert.equal((await call(null)).status, 401);
    assert.equal((await call(tokens.intern)).status, 403);
    assert.equal((await call(tokens.employee)).status, 403);
    assert.equal((await call(tokens.manager)).status, 403);
  }

  const created = await request(app)
    .post('/api/admin/dictionary')
    .set('Authorization', `Bearer ${tokens.admin}`)
    .send({ term: 'Project Atlas', type: 'PROJECT_CODE' });
  assert.equal(created.status, 201);
  const id = created.body.term.id;

  assert.equal((await request(app).delete(`/api/admin/dictionary/${id}`)).status, 401);
  for (const role of ['intern', 'employee', 'manager']) {
    assert.equal(
      (
        await request(app)
          .delete(`/api/admin/dictionary/${id}`)
          .set('Authorization', `Bearer ${tokens[role]}`)
      ).status,
      403
    );
  }
  assert.equal(
    (
      await request(app)
        .delete(`/api/admin/dictionary/${id}`)
        .set('Authorization', `Bearer ${tokens.admin}`)
    ).status,
    200
  );
});

await check('5. Login rate limit returns 429 with Retry-After', async () => {
  await seedDefault();
  const { app } = makeApp({ LOGIN_RATE_LIMIT_MAX: '3', LOGIN_RATE_LIMIT_WINDOW_MINUTES: '15' });
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await login(app, 'admin@nimbus.example', 'wrong')).status, 401);
  }
  const res = await login(app, 'admin@nimbus.example', 'wrong');
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers['retry-after']) > 0);
});

await check('6. Policy update applies immediately, audits, and rejects invalid updates', async () => {
  await seedDefault();
  const { app } = makeApp();
  const adminLogin = await login(app, 'admin@nimbus.example');
  const token = adminLogin.body.token;
  const adminId = adminLogin.body.user.id;

  const base = (await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${token}`))
    .body.policy;

  const badPayloads = [
    (() => {
      const p = structuredClone(base);
      delete p.roles.intern;
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.entityVisibility.contact.intern = 'allow';
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.routing.thresholds = { small: 0.8, medium: 0.4 };
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.routing.weights = { classifier: 0.5, heuristic: 0.2 };
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.entityGroups.PERSON = 'unknown_group';
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.roles.admin.clearance = 1;
      return p;
    })(),
    (() => {
      const p = structuredClone(base);
      p.roles.admin.departmentScope = 'own_plus_all';
      return p;
    })(),
  ];

  for (const bad of badPayloads) {
    const r = await request(app)
      .put('/api/admin/policy')
      .set('Authorization', `Bearer ${token}`)
      .send(bad);
    assert.equal(r.status, 400);
  }
  assert.equal(
    (await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${token}`)).body
      .policy.version,
    1
  );

  const valid = structuredClone(base);
  valid.entityVisibility.contact.intern = 'redact';
  const putRes = await request(app)
    .put('/api/admin/policy')
    .set('Authorization', `Bearer ${token}`)
    .send(valid);
  assert.equal(putRes.status, 200);
  assert.equal(putRes.body.policy.version, 2);

  const nextRead = (
    await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${token}`)
  ).body.policy;
  assert.equal(nextRead.version, 2);
  assert.equal(nextRead.entityVisibility.contact.intern, 'redact');

  const audits = await findAuditEntries({ action: 'policy.update' });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorId, adminId);
  assert.deepEqual(audits[0].meta.changedPaths, ['entityVisibility.contact.intern']);
});

await check('7. Retrieval scope and Qdrant filter exact match; unknown role throws', async () => {
  const policy = buildDefaultPolicy();
  assert.deepEqual(
    buildQdrantFilter(getRetrievalScopeFromPolicy({ role: 'intern', department: 'Engineering' }, policy)),
    {
      must: [
        { key: 'classification_level', range: { lte: 0 } },
        { key: 'department', match: { any: ['Engineering', 'all'] } },
      ],
    }
  );
  assert.deepEqual(
    buildQdrantFilter(getRetrievalScopeFromPolicy({ role: 'employee', department: 'HR' }, policy)),
    {
      must: [
        { key: 'classification_level', range: { lte: 1 } },
        { key: 'department', match: { any: ['HR', 'all'] } },
      ],
    }
  );
  assert.deepEqual(
    buildQdrantFilter(getRetrievalScopeFromPolicy({ role: 'manager', department: 'Finance' }, policy)),
    {
      must: [
        { key: 'classification_level', range: { lte: 2 } },
        { key: 'department', match: { any: ['Finance', 'all'] } },
      ],
    }
  );
  assert.deepEqual(
    buildQdrantFilter(getRetrievalScopeFromPolicy({ role: 'admin', department: 'all' }, policy)),
    {
      must: [{ key: 'classification_level', range: { lte: 2 } }],
    }
  );
  assert.throws(
    () => getRetrievalScopeFromPolicy({ role: 'guest', department: 'HR' }, policy),
    UnknownRoleError
  );
});

await check('8. Full entity action table + defaultAction fallback + unknown role throws', async () => {
  const policy = buildDefaultPolicy();
  const table = {
    PERSON: ['mask', 'reveal', 'reveal', 'reveal'],
    ORG: ['mask', 'reveal', 'reveal', 'reveal'],
    CLIENT: ['mask', 'reveal', 'reveal', 'reveal'],
    LOCATION: ['mask', 'reveal', 'reveal', 'reveal'],
    PROJECT_CODE: ['mask', 'reveal', 'reveal', 'reveal'],
    PRODUCT: ['mask', 'reveal', 'reveal', 'reveal'],
    EMAIL: ['mask', 'mask', 'reveal', 'reveal'],
    PHONE: ['mask', 'mask', 'reveal', 'reveal'],
    AMOUNT: ['redact', 'redact', 'reveal', 'reveal'],
    AADHAAR: ['redact', 'redact', 'mask', 'reveal'],
    PAN: ['redact', 'redact', 'mask', 'reveal'],
    GSTIN: ['redact', 'redact', 'mask', 'reveal'],
    CREDIT_CARD: ['redact', 'redact', 'mask', 'reveal'],
    BANK_ACCOUNT: ['redact', 'redact', 'mask', 'reveal'],
    IFSC: ['redact', 'redact', 'mask', 'reveal'],
    EMPLOYEE_ID: ['redact', 'redact', 'mask', 'reveal'],
    API_KEY: ['redact', 'redact', 'redact', 'mask'],
    IP_ADDRESS: ['redact', 'redact', 'redact', 'mask'],
    UNGROUPED_CUSTOM: ['mask', 'mask', 'mask', 'mask'],
  };
  const roles = ['intern', 'employee', 'manager', 'admin'];
  for (const [type, expected] of Object.entries(table)) {
    roles.forEach((role, i) => {
      assert.equal(getEntityActionFromPolicy(role, type, policy), expected[i]);
    });
  }
  assert.throws(() => getEntityActionFromPolicy('ghost', 'PERSON', policy), UnknownRoleError);
});

await check('9. Demask with createDemaskResolver differs per role and updates via PUT', async () => {
  await seedDefault();
  const { app, policyService } = makeApp();
  const vault = createVaultStack({
    masterKey: randomBytes(32).toString('base64'),
    ttlHours: 24,
    logger: silent,
  });
  const text = 'Priya Sharma | priya@nimbus.example | Rs 18,50,000 | ABCDE1234F | sk-live-9999';
  const m = await vault.maskText({
    text,
    entities: entitiesFor(text, [
      ['PERSON', 'Priya Sharma'],
      ['EMAIL', 'priya@nimbus.example'],
      ['AMOUNT', 'Rs 18,50,000'],
      ['PAN', 'ABCDE1234F'],
      ['API_KEY', 'sk-live-9999'],
    ]),
    sessionId: 'd9',
    origin: 'retrieved',
  });

  const demaskAs = (role) =>
    vault
      .demaskText({
        text: m.maskedText,
        sessionId: 'd9',
        actor: role,
        resolver: policyService.createDemaskResolver({ role }),
      })
      .then((r) => r.text);

  assert.equal(
    await demaskAs('intern'),
    '<PERSON_1> | <EMAIL_1> | [REDACTED_AMOUNT] | [REDACTED_PAN] | [REDACTED_API_KEY]'
  );
  assert.equal(
    await demaskAs('employee'),
    'Priya Sharma | <EMAIL_1> | [REDACTED_AMOUNT] | [REDACTED_PAN] | [REDACTED_API_KEY]'
  );
  assert.equal(
    await demaskAs('manager'),
    'Priya Sharma | priya@nimbus.example | Rs 18,50,000 | <PAN_1> | [REDACTED_API_KEY]'
  );
  assert.equal(
    await demaskAs('admin'),
    'Priya Sharma | priya@nimbus.example | Rs 18,50,000 | ABCDE1234F | <API_KEY_1>'
  );

  // Update via PUT /api/admin/policy
  const adminToken = (await login(app, 'admin@nimbus.example')).body.token;
  const p = (await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${adminToken}`))
    .body.policy;
  p.entityVisibility.people_orgs.intern = 'reveal';
  const putRes = await request(app)
    .put('/api/admin/policy')
    .set('Authorization', `Bearer ${adminToken}`)
    .send(p);
  assert.equal(putRes.status, 200);

  assert.equal(
    await demaskAs('intern'),
    'Priya Sharma | <EMAIL_1> | [REDACTED_AMOUNT] | [REDACTED_PAN] | [REDACTED_API_KEY]'
  );
});

await check('10. Own-input rule (user_input, attachment, retrieved-only, combined)', async () => {
  await seedDefault();
  const policyService = createPolicyService({ ttlMs: 30_000 });
  const vault = createVaultStack({
    masterKey: randomBytes(32).toString('base64'),
    ttlHours: 24,
    logger: silent,
  });

  const mUser = await vault.maskText({
    text: 'ABCDE1234F',
    entities: [{ type: 'PAN', start: 0, end: 10 }],
    sessionId: 'o1',
    origin: 'user_input',
  });
  const rUser = await vault.demaskText({
    text: mUser.maskedText,
    sessionId: 'o1',
    actor: 'intern',
    resolver: policyService.createDemaskResolver({ role: 'intern' }),
  });
  assert.equal(rUser.text, 'ABCDE1234F');

  const mAttach = await vault.maskText({
    text: 'sk-secret-1234',
    entities: [{ type: 'API_KEY', start: 0, end: 14 }],
    sessionId: 'o2',
    origin: 'attachment',
  });
  const rAttach = await vault.demaskText({
    text: mAttach.maskedText,
    sessionId: 'o2',
    actor: 'intern',
    resolver: policyService.createDemaskResolver({ role: 'intern' }),
  });
  assert.equal(rAttach.text, 'sk-secret-1234');

  const mRet = await vault.maskText({
    text: 'ABCDE1234F',
    entities: [{ type: 'PAN', start: 0, end: 10 }],
    sessionId: 'o3',
    origin: 'retrieved',
  });
  const rRetOnly = await vault.demaskText({
    text: mRet.maskedText,
    sessionId: 'o3',
    actor: 'intern',
    resolver: policyService.createDemaskResolver({ role: 'intern' }),
  });
  assert.equal(rRetOnly.text, '[REDACTED_PAN]');

  // Mask again with user_input -> origins becomes ['retrieved', 'user_input'] -> revealed
  await vault.maskText({
    text: 'ABCDE1234F',
    entities: [{ type: 'PAN', start: 0, end: 10 }],
    sessionId: 'o3',
    origin: 'user_input',
  });
  const rCombined = await vault.demaskText({
    text: mRet.maskedText,
    sessionId: 'o3',
    actor: 'intern',
    resolver: policyService.createDemaskResolver({ role: 'intern' }),
  });
  assert.equal(rCombined.text, 'ABCDE1234F');
});

await check('11. Dictionary CRUD, duplicate 409, invalid type 400, sidecar helper', async () => {
  await seedDefault();
  const { app } = makeApp();
  const token = (await login(app, 'admin@nimbus.example')).body.token;

  const add = await request(app)
    .post('/api/admin/dictionary')
    .set('Authorization', `Bearer ${token}`)
    .send({ term: 'Project Falcon', type: 'PROJECT_CODE' });
  assert.equal(add.status, 201);

  const dup = await request(app)
    .post('/api/admin/dictionary')
    .set('Authorization', `Bearer ${token}`)
    .send({ term: 'project falcon', type: 'PROJECT_CODE' });
  assert.equal(dup.status, 409);

  const bad = await request(app)
    .post('/api/admin/dictionary')
    .set('Authorization', `Bearer ${token}`)
    .send({ term: 'Bad Type', type: 'project_code' });
  assert.equal(bad.status, 400);

  assert.deepEqual(await getActiveDictionaryTerms(), [
    { term: 'Project Falcon', type: 'PROJECT_CODE' },
  ]);

  const del = await request(app)
    .delete(`/api/admin/dictionary/${add.body.term.id}`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(del.status, 200);
  assert.deepEqual(await getActiveDictionaryTerms(), []);
});

await check('12. Seed idempotency, roles/departments, and production refusal', async () => {
  const env = makeEnv();
  const r1 = await seedDatabase({ env, logger: silent });
  const r2 = await seedDatabase({ env, logger: silent });
  assert.equal(r1.totalUsers, 7);
  assert.equal(r2.totalUsers, 7);
  assert.equal(r2.usersCreated, 0);
  assert.equal((await Policy.findOne({ key: 'active' }).lean()).version, 1);

  const prodEnvNoAllow = loadEnv({
    NODE_ENV: 'production',
    CLIENT_ORIGIN: 'https://sentinel.vercel.app',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.com/db',
    JWT_SECRET: 'a'.repeat(32),
    VAULT_MASTER_KEY: 'b'.repeat(44),
    SEED_PASSWORD: 'StrongPassword#2026',
    LOG_LEVEL: 'silent',
  });
  await assert.rejects(() => seedDatabase({ env: prodEnvNoAllow, logger: silent }), SeedError);
});

await check('13. CORS preflight with Authorization allowed; disallowed omits headers', async () => {
  await seedDefault();
  const { app } = makeApp({ CLIENT_ORIGIN: 'https://sentinel.vercel.app' });
  const ok = await request(app)
    .options('/api/admin/policy')
    .set('Origin', 'https://sentinel.vercel.app')
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'Authorization');
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['access-control-allow-origin'], 'https://sentinel.vercel.app');
  assert.ok(ok.headers['access-control-allow-headers'].toLowerCase().includes('authorization'));

  const bad = await request(app)
    .options('/api/admin/policy')
    .set('Origin', 'https://untrusted.example.com')
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'Authorization');
  assert.equal(bad.headers['access-control-allow-origin'], undefined);
  assert.equal(bad.headers['access-control-allow-headers'], undefined);
});

await check('14. Regression: verify:phase2 and full Vitest suite pass', async () => {
  const backendDir = fileURLToPath(new URL('..', import.meta.url));
  const p2 = spawnSync(process.execPath, ['scripts/verify-phase2.js'], {
    cwd: backendDir,
    encoding: 'utf8',
  });
  assert.equal(p2.status, 0, `verify-phase2 failed: ${p2.stdout} ${p2.stderr}`);

  const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
  const vt = spawnSync(process.execPath, [vitestCli, 'run', '--pool=forks'], {
    cwd: backendDir,
    encoding: 'utf8',
  });
  assert.equal(vt.status, 0, `vitest failed: ${vt.stdout} ${vt.stderr}`);
});

await check('15. Log safety: no password, token, or passwordHash in logger output', async () => {
  await seedDefault();
  const chunks = [];
  const stream = new Writable({
    write(chunk, _e, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  const capturingLogger = pino(
    {
      level: 'trace',
      redact: {
        paths: ['req.headers.authorization', '*.password', '*.passwordHash', '*.token'],
        censor: '[REDACTED]',
      },
    },
    stream
  );
  const { app } = makeApp({}, capturingLogger);
  const adminDoc = await User.findOne({ email: 'admin@nimbus.example' }).select('+passwordHash').lean();

  const badPass = 'WrongSecretPass#999';
  await login(app, 'admin@nimbus.example', badPass);
  const ok = await login(app, 'admin@nimbus.example', DEV_DEFAULT_SEED_PASSWORD);
  const token = ok.body.token;

  const p = (await request(app).get('/api/admin/policy').set('Authorization', `Bearer ${token}`))
    .body.policy;
  p.sensitivity.threshold = 0.8;
  const putRes = await request(app)
    .put('/api/admin/policy')
    .set('Authorization', `Bearer ${token}`)
    .send(p);
  assert.equal(putRes.status, 200);

  const logs = chunks.join('');
  assert.ok(logs.length > 0);
  for (const s of [DEV_DEFAULT_SEED_PASSWORD, badPass, token, adminDoc.passwordHash]) {
    assert.ok(!logs.includes(s), 'Sensitive value leaked in logs');
  }
});

await db.stop();
process.stdout.write(
  failures === 0 ? '\nAll 15 Phase 3 checks passed.\n' : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
