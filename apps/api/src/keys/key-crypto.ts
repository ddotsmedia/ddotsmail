import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const KEY_PREFIX_TAG = 'ddm';
const KEY_RE = /^ddm_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/;

export type GeneratedKey = { token: string; prefix: string; hash: Buffer };

/** HMAC-SHA256(pepper, secret): the secret is 256 random bits so a fast keyed hash is appropriate. */
export function hashSecret(pepper: string, secret: string): Buffer {
  return createHmac('sha256', pepper).update(secret).digest();
}

export function generateKey(pepper: string): GeneratedKey {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return {
    token: `${KEY_PREFIX_TAG}_${prefix}_${secret}`,
    prefix,
    hash: hashSecret(pepper, secret),
  };
}

export function parseKey(token: string): { prefix: string; secret: string } | null {
  const m = KEY_RE.exec(token);
  return m ? { prefix: m[1]!, secret: m[2]! } : null;
}

export function verifySecret(pepper: string, secret: string, expected: Buffer): boolean {
  const actual = hashSecret(pepper, secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
