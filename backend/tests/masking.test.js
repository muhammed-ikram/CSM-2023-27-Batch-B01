import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMemoryDb } from '../scripts/lib/memoryDb.js';
import { MaskingInputError } from '../src/services/vault/errors.js';
import { PLACEHOLDER_REGEX, createTokenRegex } from '../src/services/masking/placeholder.js';
import { MODELS, entitiesFor, makeStack } from './helpers/stack.js';

let db;
let s;
beforeAll(async () => {
  db = await startMemoryDb(MODELS);
}, 120000);
afterAll(async () => db?.stop());
beforeEach(async () => {
  await db.clear();
  s = makeStack();
});

const roundTrip = async (text, entities, sessionId = 'sess-rt') => {
  const masked = await s.maskText({ text, entities, sessionId, origin: 'user_input' });
  const back = await s.demaskText({
    text: masked.maskedText,
    sessionId,
    actor: 'test',
    unsafeRestoreAll: true,
  });
  return { masked, back };
};

describe('placeholder regex', () => {
  it('matches TYPE_N including underscored dictionary types', () => {
    expect(PLACEHOLDER_REGEX.exec('<PROJECT_CODE_12>').slice(1)).toEqual(['PROJECT_CODE', '12']);
    expect(PLACEHOLDER_REGEX.test('<PERSON_0>')).toBe(false);
    expect(PLACEHOLDER_REGEX.test('<person_1>')).toBe(false);
    expect(PLACEHOLDER_REGEX.test('<PERSON_1')).toBe(false);
    expect([...'a <A_1> b <B_2>'.matchAll(createTokenRegex())]).toHaveLength(2);
  });
});

describe('maskText', () => {
  it('replaces entities with exact placeholders and offsets', async () => {
    const text = 'Mail Priya Sharma at priya@nimbus.example now';
    const entities = entitiesFor(text, [
      ['PERSON', 'Priya Sharma'],
      ['EMAIL', 'priya@nimbus.example'],
    ]);
    const { maskedText, placeholders } = await s.maskText({
      text,
      entities,
      sessionId: 'a',
      origin: 'user_input',
    });
    expect(maskedText).toBe('Mail <PERSON_1> at <EMAIL_1> now');
    expect(placeholders).toEqual([
      { placeholder: '<PERSON_1>', type: 'PERSON', start: 5, end: 17, origin: 'user_input' },
      { placeholder: '<EMAIL_1>', type: 'EMAIL', start: 21, end: 41, origin: 'user_input' },
    ]);
  });

  it('round-trips adjacent entities, start/end entities and repeated values', async () => {
    const text = 'Priya,Priya Sharma+919876543210 and priya sharma';
    const entities = entitiesFor(text, [
      ['PERSON', 'Priya'],
      ['PERSON', 'Priya Sharma'],
      ['PHONE', '+919876543210'],
      ['PERSON', 'priya sharma'],
    ]);
    const { masked, back } = await roundTrip(text, entities);
    expect(masked.maskedText).toBe('<PERSON_1>,<PERSON_2><PHONE_1> and <PERSON_2>');
    expect(back.text).toBe(
      'Priya,Priya Sharma+919876543210 and Priya Sharma' // second form returns first-seen casing
    );
  });

  it('round-trips repeated identical values exactly', async () => {
    const text = 'Priya Sharma met Priya Sharma';
    const { masked, back } = await roundTrip(
      text,
      entitiesFor(text, [
        ['PERSON', 'Priya Sharma'],
        ['PERSON', 'Priya Sharma'],
      ])
    );
    expect(masked.maskedText).toBe('<PERSON_1> met <PERSON_1>');
    expect(back.text).toBe(text);
  });

  it('handles emoji and non-Latin text with code-point offsets', async () => {
    const text = '😀😀 प्रिया शर्मा 🎉 → Müller 北京 😀';
    const entities = entitiesFor(text, [
      ['PERSON', 'प्रिया शर्मा'],
      ['PERSON', 'Müller'],
      ['LOCATION', '北京'],
    ]);
    const { masked, back } = await roundTrip(text, entities);
    expect(masked.maskedText).toBe('😀😀 <PERSON_1> 🎉 → <PERSON_2> <LOCATION_1> 😀');
    expect(back.text).toBe(text);
  });

  it('drops overlaps deterministically: earlier start wins, then longer, then type', async () => {
    const text = 'abcdefghij';
    const run = (entities) =>
      s.maskText({ text, entities, sessionId: `o-${Math.random()}`, origin: 'user_input' });
    // partial overlap: earlier start wins
    let r = await run([
      { type: 'ORG', start: 3, end: 8 },
      { type: 'PERSON', start: 1, end: 5 },
    ]);
    expect(r.maskedText).toBe('a<PERSON_1>fghij');
    expect(r.droppedEntities).toEqual([{ type: 'ORG', start: 3, end: 8, reason: 'overlap' }]);
    // same start: longer wins
    r = await run([
      { type: 'PERSON', start: 2, end: 4 },
      { type: 'ORG', start: 2, end: 6 },
    ]);
    expect(r.maskedText).toBe('ab<ORG_1>ghij');
    // identical span: alphabetical type wins
    r = await run([
      { type: 'PERSON', start: 0, end: 3 },
      { type: 'ORG', start: 0, end: 3 },
    ]);
    expect(r.maskedText).toBe('<ORG_1>defghij');
    // adjacent are both kept, input order irrelevant
    r = await run([
      { type: 'ORG', start: 3, end: 6 },
      { type: 'PERSON', start: 0, end: 3 },
    ]);
    expect(r.maskedText).toBe('<PERSON_1><ORG_1>ghij');
    expect(r.droppedEntities).toEqual([]);
  });

  it('rejects malformed entities and never corrupts text', async () => {
    const base = { text: 'hello world', sessionId: 'x', origin: 'user_input' };
    for (const bad of [
      { type: 'PERSON', start: -1, end: 3 },
      { type: 'PERSON', start: 3, end: 3 },
      { type: 'PERSON', start: 5, end: 3 },
      { type: 'PERSON', start: 0, end: 99 },
      { type: 'PERSON', start: 0.5, end: 3 },
      { type: 'PERSON', start: '0', end: 3 },
      { type: 'person', start: 0, end: 3 },
      { type: 'PERSON_1', start: 0, end: 3 },
      null,
    ]) {
      await expect(s.maskText({ ...base, entities: [bad] })).rejects.toThrow(MaskingInputError);
    }
    await expect(s.maskText({ ...base, entities: 'nope' })).rejects.toThrow(MaskingInputError);
    await expect(s.maskText({ ...base, entities: [], origin: 'other' })).rejects.toThrow(
      MaskingInputError
    );
    expect((await s.maskText({ ...base, entities: [] })).maskedText).toBe('hello world');
  });

  it('drops whitespace-only entities', async () => {
    const r = await s.maskText({
      text: 'a   b',
      entities: [{ type: 'PERSON', start: 1, end: 4 }],
      sessionId: 'w',
      origin: 'user_input',
    });
    expect(r.maskedText).toBe('a   b');
    expect(r.droppedEntities[0].reason).toBe('empty');
  });
});

describe('placeholder assignment', () => {
  const one = async (sessionId, type, value) => {
    const r = await s.maskText({
      text: value,
      entities: [{ type, start: 0, end: Array.from(value).length }],
      sessionId,
      origin: 'user_input',
    });
    return r.maskedText;
  };

  it('same value same placeholder; different values differ; counters per type; new session restarts', async () => {
    expect(await one('A', 'PERSON', 'Priya Sharma')).toBe('<PERSON_1>');
    expect(await one('A', 'PERSON', 'Priya Sharma')).toBe('<PERSON_1>');
    expect(await one('A', 'PERSON', 'Rahul Verma')).toBe('<PERSON_2>');
    expect(await one('A', 'ORG', 'Nimbus')).toBe('<ORG_1>');
    expect(await one('A', 'PROJECT_CODE', 'Falcon')).toBe('<PROJECT_CODE_1>');
    expect(await one('B', 'PERSON', 'Rahul Verma')).toBe('<PERSON_1>');
  });

  it('normalizes phone spacing and name case to the same placeholder', async () => {
    const a = await one('N', 'PHONE', '+91 98765 43210');
    expect(a).toBe('<PHONE_1>');
    expect(await one('N', 'PHONE', '+91-98765-43210')).toBe(a);
    expect(await one('N', 'PHONE', '+919876543210')).toBe(a);
    expect(await one('N', 'PERSON', 'priya sharma')).toBe('<PERSON_1>');
    expect(await one('N', 'PERSON', 'PRIYA   SHARMA')).toBe('<PERSON_1>');
    expect(await one('N', 'API_KEY', 'AbCdEf1234567890')).toBe('<API_KEY_1>');
    expect(await one('N', 'API_KEY', 'abcdef1234567890')).toBe('<API_KEY_2>');
  });

  it('20 parallel masks of the same new value give one entry and one placeholder', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => one('C', 'PERSON', 'Priya Sharma'))
    );
    expect(new Set(results).size).toBe(1);
    const entries = await mongoose.connection
      .collection('vault_entries')
      .find({ sessionId: 'C' })
      .toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0].placeholder).toBe(results[0]);
    // Race losers may leave gaps in the numbering (documented), but a new value is still unique.
    const next = await one('C', 'PERSON', 'Rahul Verma');
    expect(next).not.toBe(results[0]);
    expect(Number(/_(\d+)>/.exec(next)[1])).toBeGreaterThanOrEqual(2);
  });

  it('20 parallel masks of distinct values give 20 unique gap-free numbers', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => one('D', 'PERSON', `Person Number ${i}`))
    );
    const nums = results.map((p) => Number(/_(\d+)>/.exec(p)[1])).sort((a, b) => a - b);
    expect(nums).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(
      await mongoose.connection.collection('vault_entries').countDocuments({ sessionId: 'D' })
    ).toBe(20);
  });

  it('stores origins as a unique set via $addToSet when masked again with a new origin', async () => {
    const mask = (origin) =>
      s.maskText({
        text: 'Priya',
        entities: [{ type: 'PERSON', start: 0, end: 5 }],
        sessionId: 'O',
        origin,
      });
    const first = await mask('retrieved');
    expect(first.placeholders[0].origin).toBe('retrieved');
    const second = await mask('user_input');
    expect(second.placeholders[0].origin).toBe('retrieved');
    await mask('retrieved');
    const doc = await mongoose.connection.collection('vault_entries').findOne({ sessionId: 'O' });
    expect(doc.origins).toEqual(['retrieved', 'user_input']);
  });
});

describe('placeholder-like input', () => {
  const cases = [
    '<PERSON_1>',
    '<\\PERSON_1>',
    '<\\\\PERSON_1> and <PERSON_1> and <PROJECT_CODE_9>',
    'a<PERSON_1>b<EMAIL_2>c',
    '<PERSON_1',
    '<PERSON_01> <person_1> <PERSON_>',
  ];

  it.each(cases)('round-trips %j unchanged and never reveals a vault value', async (literal) => {
    await s.maskText({
      text: 'Priya Sharma',
      entities: [{ type: 'PERSON', start: 0, end: 12 }],
      sessionId: 'L',
      origin: 'user_input',
    });
    const text = `${literal} Priya Sharma`;
    const entities = [
      { type: 'PERSON', start: Array.from(literal).length + 1, end: Array.from(text).length },
    ];
    const masked = await s.maskText({ text, entities, sessionId: 'L', origin: 'user_input' });
    expect(masked.maskedText.endsWith(' <PERSON_1>')).toBe(true);
    // a literal real-looking placeholder must not survive as a real one
    const realTokens = [...masked.maskedText.matchAll(createTokenRegex())].filter(
      (m) => m[1] === ''
    );
    expect(realTokens.map((m) => m[0])).toEqual(['<PERSON_1>']);
    const back = await s.demaskText({
      text: masked.maskedText,
      sessionId: 'L',
      actor: 't',
      unsafeRestoreAll: true,
    });
    expect(back.text).toBe(text);
  });

  it('escapes with exactly one extra backslash', async () => {
    const r = await s.maskText({
      text: '<PERSON_1> <\\PERSON_1>',
      entities: [],
      sessionId: 'E',
      origin: 'user_input',
    });
    expect(r.maskedText).toBe('<\\PERSON_1> <\\\\PERSON_1>');
  });

  it('keeps a literal placeholder that sits inside an entity-adjacent segment safe', async () => {
    const text = '<PERSON_1>Priya Sharma<PERSON_1>';
    const { masked, back } = await roundTrip(
      text,
      entitiesFor(text, [['PERSON', 'Priya Sharma']]),
      'E2'
    );
    expect(masked.maskedText).toBe('<\\PERSON_1><PERSON_1><\\PERSON_1>');
    expect(back.text).toBe(text);
  });
});

describe('no plaintext at rest and TTL', () => {
  it('stores no plaintext in any collection and sets expiry from VAULT_TTL_HOURS', async () => {
    const stack = makeStack({ ttlHours: 6 });
    const secret = 'ZebraSecret Value 4455';
    const text = `x ${secret} y`;
    await stack.maskText({
      text,
      entities: entitiesFor(text, [['API_KEY', secret]]),
      sessionId: 'T',
      origin: 'user_input',
    });
    await stack.demaskText({
      text: '<API_KEY_1>',
      sessionId: 'T',
      actor: 'u',
      unsafeRestoreAll: true,
    });
    for (const name of ['vault_entries', 'sessions', 'audit_logs']) {
      const dump = JSON.stringify(await mongoose.connection.collection(name).find({}).toArray());
      expect(dump).not.toContain('ZebraSecret');
      expect(dump).not.toContain('4455');
    }
    const entry = await mongoose.connection.collection('vault_entries').findOne({ sessionId: 'T' });
    expect(entry.expiresAt.getTime() - entry.createdAt.getTime()).toBe(6 * 3600 * 1000);
    const indexes = await mongoose.connection.collection('vault_entries').indexes();
    const ttl = indexes.find((i) => i.key.expiresAt === 1);
    expect(ttl.expireAfterSeconds).toBe(0);
    expect(indexes.find((i) => i.name === 'sessionId_1_placeholder_1').unique).toBe(true);
    expect(indexes.find((i) => i.name === 'sessionId_1_type_1_valueHmac_1').unique).toBe(true);
    const session = await mongoose.connection.collection('sessions').findOne({ sessionId: 'T' });
    expect(session.counters).toEqual({ API_KEY: 1 });
    expect(session.expiresAt.getTime()).toBeGreaterThanOrEqual(entry.expiresAt.getTime() - 5000);
  });

  it('ignores expired entries and issues a fresh placeholder after expiry', async () => {
    let t = new Date('2030-01-01T00:00:00Z');
    const stack = makeStack({ ttlHours: 1, now: () => t });
    const mask = () =>
      stack.maskText({
        text: 'Priya',
        entities: [{ type: 'PERSON', start: 0, end: 5 }],
        sessionId: 'X',
        origin: 'user_input',
      });
    expect((await mask()).maskedText).toBe('<PERSON_1>');
    t = new Date('2030-01-01T02:00:00Z');
    const demasked = await stack.demaskText({
      text: '<PERSON_1>',
      sessionId: 'X',
      actor: 'u',
      unsafeRestoreAll: true,
    });
    expect(demasked.text).toBe('<PERSON_1>');
    expect(demasked.unknown).toEqual(['<PERSON_1>']);
    expect((await mask()).maskedText).toBe('<PERSON_2>');
  });
});
