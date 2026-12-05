import { describe, expect, it } from 'vitest';
import { createVaultCrypto, parseMasterKey } from '../src/services/vault/crypto.js';
import { normalizeValue } from '../src/services/vault/normalize.js';
import { VaultDecryptError, VaultKeyError } from '../src/services/vault/errors.js';
import { randomKey } from './helpers/stack.js';

const enc = (crypto, over = {}) =>
  crypto.encrypt({
    sessionId: 's1',
    placeholder: '<PERSON_1>',
    plaintext: 'Priya Sharma',
    ...over,
  });

describe('master key validation', () => {
  it('accepts a 32-byte base64 key', () => {
    expect(parseMasterKey(randomKey())).toHaveLength(32);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not base64', 'this is definitely not base64 !!!!'],
    ['too short', Buffer.alloc(16, 7).toString('base64')],
    ['too long', Buffer.alloc(33, 7).toString('base64')],
  ])('rejects a %s key without leaking it', (_name, key) => {
    let error;
    try {
      parseMasterKey(key);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(VaultKeyError);
    if (typeof key === 'string' && key) expect(error.message).not.toContain(key);
  });
});

describe('AES-256-GCM vault crypto', () => {
  it('round-trips and uses 12-byte IV and 16-byte tag', () => {
    const c = createVaultCrypto(randomKey());
    const v = enc(c);
    expect(Buffer.from(v.iv, 'base64')).toHaveLength(12);
    expect(Buffer.from(v.tag, 'base64')).toHaveLength(16);
    expect(c.decrypt({ sessionId: 's1', placeholder: '<PERSON_1>', valueEncrypted: v })).toBe(
      'Priya Sharma'
    );
  });

  it('gives a different IV and ciphertext for the same plaintext', () => {
    const c = createVaultCrypto(randomKey());
    const a = enc(c);
    const b = enc(c);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('fails on tampered ciphertext, tampered tag and tampered IV', () => {
    const c = createVaultCrypto(randomKey());
    const v = enc(c);
    const flip = (b64) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] ^= 0x01;
      return buf.toString('base64');
    };
    const base = { sessionId: 's1', placeholder: '<PERSON_1>' };
    for (const bad of [
      { ...v, ciphertext: flip(v.ciphertext) },
      { ...v, tag: flip(v.tag) },
      { ...v, iv: flip(v.iv) },
    ]) {
      expect(() => c.decrypt({ ...base, valueEncrypted: bad })).toThrow(VaultDecryptError);
    }
  });

  it('fails with a wrong key', () => {
    const v = enc(createVaultCrypto(randomKey()));
    const other = createVaultCrypto(randomKey());
    expect(() =>
      other.decrypt({ sessionId: 's1', placeholder: '<PERSON_1>', valueEncrypted: v })
    ).toThrow(VaultDecryptError);
  });

  it('binds the ciphertext to sessionId and placeholder', () => {
    const c = createVaultCrypto(randomKey());
    const v = enc(c);
    expect(() =>
      c.decrypt({ sessionId: 's1', placeholder: '<PERSON_2>', valueEncrypted: v })
    ).toThrow(VaultDecryptError);
    expect(() =>
      c.decrypt({ sessionId: 's2', placeholder: '<PERSON_1>', valueEncrypted: v })
    ).toThrow(VaultDecryptError);
  });

  it('keeps the encryption and HMAC subkeys separate (HMAC differs per key, is hex SHA-256)', () => {
    const key = randomKey();
    const a = createVaultCrypto(key).hmac('PERSON', 'Priya');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(createVaultCrypto(key).hmac('PERSON', 'Priya')).toBe(a);
    expect(createVaultCrypto(randomKey()).hmac('PERSON', 'Priya')).not.toBe(a);
  });

  it('includes the type in the HMAC', () => {
    const c = createVaultCrypto(randomKey());
    expect(c.hmac('PERSON', 'falcon')).not.toBe(c.hmac('PROJECT_CODE', 'falcon'));
  });
});

describe('normalization', () => {
  it.each([
    ['PERSON', '  Priya   SHARMA ', 'priya sharma'],
    ['ORG', 'Nimbus  Corp', 'nimbus corp'],
    ['EMAIL', 'Priya.Sharma@Nimbus.Example', 'priya.sharma@nimbus.example'],
    ['PROJECT_CODE', 'Falcon', 'falcon'],
    ['PHONE', '+91 98765 43210', '+9198765 43210'.replace(' ', '')],
    ['PHONE', '+91-98765-43210', '+919876543210'],
    ['AADHAAR', '2345 6789 0123', '234567890123'],
    ['CREDIT_CARD', '4111-1111 1111-1111', '4111111111111111'],
    ['BANK_ACCOUNT', '1234 5678-9012', '123456789012'],
    ['API_KEY', ' AbC  dEf ', 'AbC dEf'],
  ])('%s: %j -> %j', (type, input, expected) => {
    expect(normalizeValue(type, input)).toBe(expected);
  });
});
