import { describe, expect, it } from 'vitest';
import { generateKey, hashSecret, parseKey, verifySecret } from './key-crypto.js';

const PEPPER = 'pepper-pepper-pepper';

describe('api key crypto', () => {
  it('generates parseable, unique tokens', () => {
    const a = generateKey(PEPPER);
    const b = generateKey(PEPPER);
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^ddm_[0-9a-f]{12}_/);
    expect(parseKey(a.token)?.prefix).toBe(a.prefix);
  });
  it('never stores the secret; the hash verifies only the right secret and pepper', () => {
    const k = generateKey(PEPPER);
    const { secret } = parseKey(k.token)!;
    expect(k.hash.toString('utf8')).not.toContain(secret);
    expect(verifySecret(PEPPER, secret, k.hash)).toBe(true);
    expect(verifySecret(PEPPER, secret + 'x', k.hash)).toBe(false);
    expect(verifySecret('other-pepper', secret, k.hash)).toBe(false);
    expect(hashSecret(PEPPER, secret)).toHaveLength(32);
  });
  it('rejects malformed tokens', () => {
    for (const t of [
      '',
      'ddm_',
      'sk_abc',
      'ddm_zzzzzzzzzzzz_' + 'a'.repeat(43),
      'ddm_' + '0'.repeat(12) + '_short',
    ]) {
      expect(parseKey(t)).toBeNull();
    }
  });
});
