import { Writable } from 'node:stream';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { AuditLog } from '../src/models/auditLog.js';
import { createAuditEntry, findAuditEntries } from '../src/services/vault/audit.js';
import { DemaskPolicyError, VaultDecryptError } from '../src/services/vault/errors.js';
import { MODELS, entitiesFor, makeStack } from './helpers/stack.js';

let db;
beforeAll(async () => {
  db = await startMemoryDb(MODELS);
}, 120000);
afterAll(async () => db?.stop());
beforeEach(async () => db.clear());

const TEXT = 'Priya Sharma, priya@nimbus.example, ABCDE1234F';
const PAIRS = [
  ['PERSON', 'Priya Sharma'],
  ['EMAIL', 'priya@nimbus.example'],
  ['PAN', 'ABCDE1234F'],
];

async function setup(sessionId = 'S', origin = 'user_input', stack = makeStack()) {
  const masked = await stack.maskText({
    text: TEXT,
    entities: entitiesFor(TEXT, PAIRS),
    sessionId,
    origin,
  });
  return { stack, masked: masked.maskedText };
}

describe('demaskText resolver', () => {
  it('applies reveal, mask and redact in one mixed text and passes type and origins', async () => {
    const { stack, masked } = await setup('S', 'attachment');
    expect(masked).toBe('<PERSON_1>, <EMAIL_1>, <PAN_1>');
    const seen = [];
    const out = await stack.demaskText({
      text: `${masked} / <PERSON_1> / <PERSON_9>`,
      sessionId: 'S',
      actor: 'u1',
      resolver: (info) => {
        seen.push(info);
        return { PERSON: 'reveal', EMAIL: 'mask', PAN: 'redact' }[info.type];
      },
    });
    expect(out.text).toBe('Priya Sharma, <EMAIL_1>, [REDACTED_PAN] / Priya Sharma / <PERSON_9>');
    expect(out.revealed).toEqual(['<PERSON_1>']);
    expect(out.masked).toEqual(['<EMAIL_1>']);
    expect(out.redacted).toEqual(['<PAN_1>']);
    expect(out.unknown).toEqual(['<PERSON_9>']);
    expect(seen).toEqual([
      { placeholder: '<PERSON_1>', type: 'PERSON', origins: ['attachment'] },
      { placeholder: '<EMAIL_1>', type: 'EMAIL', origins: ['attachment'] },
      { placeholder: '<PAN_1>', type: 'PAN', origins: ['attachment'] },
    ]);
  });

  it('supports async resolvers and rejects invalid decisions', async () => {
    const { stack, masked } = await setup();
    const out = await stack.demaskText({
      text: masked,
      sessionId: 'S',
      actor: 'u',
      resolver: async () => 'reveal',
    });
    expect(out.text).toBe(TEXT);
    await expect(
      stack.demaskText({ text: masked, sessionId: 'S', actor: 'u', resolver: () => 'yes' })
    ).rejects.toThrow(DemaskPolicyError);
    await expect(
      stack.demaskText({ text: masked, sessionId: 'S', actor: 'u', resolver: () => undefined })
    ).rejects.toThrow(DemaskPolicyError);
  });

  it('throws without a resolver unless unsafeRestoreAll is exactly true', async () => {
    const { stack, masked } = await setup();
    await expect(stack.demaskText({ text: masked, sessionId: 'S', actor: 'u' })).rejects.toThrow(
      DemaskPolicyError
    );
    for (const v of [false, 'true', 1, undefined]) {
      await expect(
        stack.demaskText({ text: masked, sessionId: 'S', actor: 'u', unsafeRestoreAll: v })
      ).rejects.toThrow(DemaskPolicyError);
    }
    expect(
      (await stack.demaskText({ text: masked, sessionId: 'S', actor: 'u', unsafeRestoreAll: true }))
        .text
    ).toBe(TEXT);
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it('requires an actor', async () => {
    const { stack, masked } = await setup();
    await expect(
      stack.demaskText({ text: masked, sessionId: 'S', unsafeRestoreAll: true })
    ).rejects.toThrow(DemaskPolicyError);
  });

  it('never decrypts values that are not revealed', async () => {
    const { stack, masked } = await setup();
    // corrupt the EMAIL entry: a mask/redact-only demask must not touch it, a reveal must fail
    await mongoose.connection
      .collection('vault_entries')
      .updateOne(
        { placeholder: '<EMAIL_1>' },
        { $set: { 'valueEncrypted.tag': 'AAAAAAAAAAAAAAAAAAAAAA==' } }
      );
    const out = await stack.demaskText({
      text: masked,
      sessionId: 'S',
      actor: 'u',
      resolver: (i) => (i.type === 'EMAIL' ? 'redact' : 'reveal'),
    });
    expect(out.text).toBe('Priya Sharma, [REDACTED_EMAIL], ABCDE1234F');
    await expect(
      stack.demaskText({ text: masked, sessionId: 'S', actor: 'u', resolver: () => 'reveal' })
    ).rejects.toThrow(VaultDecryptError);
  });
});

describe('session isolation', () => {
  it('does not reveal a placeholder from another session', async () => {
    const { stack } = await setup('A');
    await stack.maskText({
      text: 'Other Person',
      entities: [{ type: 'PERSON', start: 0, end: 12 }],
      sessionId: 'B',
      origin: 'user_input',
    });
    const out = await stack.demaskText({
      text: '<PERSON_1> <EMAIL_1>',
      sessionId: 'B',
      actor: 'u',
      unsafeRestoreAll: true,
    });
    expect(out.text).toBe('Other Person <EMAIL_1>');
    const c = await stack.demaskText({
      text: '<PERSON_1>',
      sessionId: 'C',
      actor: 'u',
      unsafeRestoreAll: true,
    });
    expect(c.text).toBe('<PERSON_1>');
    expect(c.unknown).toEqual(['<PERSON_1>']);
  });

  it('refuses a ciphertext moved to another session or placeholder', async () => {
    const { stack } = await setup('A');
    const col = mongoose.connection.collection('vault_entries');
    const person = await col.findOne({ sessionId: 'A', placeholder: '<PERSON_1>' });
    // move to another placeholder in the same session
    await col.updateOne(
      { sessionId: 'A', placeholder: '<EMAIL_1>' },
      { $set: { valueEncrypted: person.valueEncrypted } }
    );
    await expect(
      stack.demaskText({ text: '<EMAIL_1>', sessionId: 'A', actor: 'u', unsafeRestoreAll: true })
    ).rejects.toThrow(VaultDecryptError);
    // copy into another session under the same placeholder
    const rest = { ...person };
    delete rest._id;
    await col.insertOne({ ...rest, sessionId: 'Z' });
    await expect(
      stack.demaskText({ text: '<PERSON_1>', sessionId: 'Z', actor: 'u', unsafeRestoreAll: true })
    ).rejects.toThrow(VaultDecryptError);
  });
});

describe('audit log', () => {
  it('writes one entry with placeholders and no values when values are revealed', async () => {
    const { stack, masked } = await setup('S');
    await stack.demaskText({
      text: `${masked} ${masked}`,
      sessionId: 'S',
      actor: 'user-42',
      traceId: 'trace-1',
      resolver: (i) => (i.type === 'PAN' ? 'redact' : 'reveal'),
    });
    const entries = await findAuditEntries({ sessionId: 'S' });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorId: 'user-42',
      action: 'vault.decrypt',
      sessionId: 'S',
      traceId: 'trace-1',
      meta: { placeholders: ['<PERSON_1>', '<EMAIL_1>'], count: 2 },
    });
    expect(entries[0].at).toBeInstanceOf(Date);
    const dump = JSON.stringify(entries);
    for (const v of ['Priya', 'nimbus', 'ABCDE1234F']) expect(dump).not.toContain(v);
  });

  it('writes nothing when only masking, redacting or hitting unknown placeholders', async () => {
    const { stack, masked } = await setup('S');
    await stack.demaskText({
      text: `${masked} <X_1>`,
      sessionId: 'S',
      actor: 'u',
      resolver: (i) => (i.type === 'PERSON' ? 'mask' : 'redact'),
    });
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  it('exposes append and read only; update and delete throw', async () => {
    await createAuditEntry({ actorId: 'a', action: 'test.event', sessionId: 's' });
    const doc = await AuditLog.findOne();
    const ops = {
      updateOne: () => AuditLog.updateOne({}, { $set: { actorId: 'x' } }),
      updateMany: () => AuditLog.updateMany({}, { $set: { actorId: 'x' } }),
      replaceOne: () => AuditLog.replaceOne({}, { actorId: 'x', action: 'y' }),
      findOneAndUpdate: () => AuditLog.findOneAndUpdate({}, { $set: { actorId: 'x' } }),
      findOneAndReplace: () => AuditLog.findOneAndReplace({}, { actorId: 'x', action: 'y' }),
      findOneAndDelete: () => AuditLog.findOneAndDelete({}),
      deleteOne: () => AuditLog.deleteOne({}),
      deleteMany: () => AuditLog.deleteMany({}),
      findByIdAndUpdate: () => AuditLog.findByIdAndUpdate(doc._id, { $set: { actorId: 'x' } }),
      findByIdAndDelete: () => AuditLog.findByIdAndDelete(doc._id),
      'doc.save': async () => {
        doc.actorId = 'changed';
        return doc.save();
      },
      'doc.updateOne': () => doc.updateOne({ $set: { actorId: 'x' } }),
      'doc.deleteOne': () => doc.deleteOne(),
      bulkWrite: () => AuditLog.bulkWrite([{ deleteOne: { filter: {} } }]),
    };
    for (const [name, run] of Object.entries(ops)) {
      await expect(Promise.resolve().then(run), name).rejects.toThrow(/append-only/);
    }
    const stored = await mongoose.connection.collection('audit_logs').find({}).toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].actorId).toBe('a');
  });

  it('fails closed: no plaintext is returned if the audit write fails', async () => {
    const stack = makeStack();
    const masked = await stack.maskText({
      text: 'Priya',
      entities: [{ type: 'PERSON', start: 0, end: 5 }],
      sessionId: 'F',
      origin: 'user_input',
    });
    const original = AuditLog.create;
    AuditLog.create = () => Promise.reject(new Error('audit down'));
    try {
      await expect(
        stack.demaskText({
          text: masked.maskedText,
          sessionId: 'F',
          actor: 'u',
          unsafeRestoreAll: true,
        })
      ).rejects.toThrow('audit down');
    } finally {
      AuditLog.create = original;
    }
  });
});

describe('log safety', () => {
  it('never logs plaintext values, keys, IVs or tags', async () => {
    const chunks = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });
    const stack = makeStack({ stream });
    const secrets = ['Priya Sharma', 'priya@nimbus.example', 'ABCDE1234F'];
    const masked = await stack.maskText({
      text: TEXT,
      entities: entitiesFor(TEXT, PAIRS),
      sessionId: 'LOG',
      origin: 'user_input',
    });
    await stack.demaskText({
      text: masked.maskedText,
      sessionId: 'LOG',
      actor: 'u',
      unsafeRestoreAll: true,
    });
    await expect(
      stack.demaskText({ text: masked.maskedText, sessionId: 'LOG', actor: 'u' })
    ).rejects.toThrow();
    const logs = chunks.join('');
    expect(logs.length).toBeGreaterThan(0);
    for (const v of [...secrets, 'Sharma', 'nimbus', stack.key]) expect(logs).not.toContain(v);
    const doc = await mongoose.connection.collection('vault_entries').findOne({ sessionId: 'LOG' });
    for (const v of [
      doc.valueEncrypted.iv,
      doc.valueEncrypted.tag,
      doc.valueEncrypted.ciphertext,
      doc.valueHmac,
    ]) {
      expect(logs).not.toContain(v);
    }
  });
});
