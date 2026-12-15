import { createHmac, timingSafeEqual } from 'node:crypto';

export type SvixHeaders = { id?: string; timestamp?: string; signature?: string };

/**
 * Verifies a Svix-style signature (used by Resend). `secret` is the dashboard value `whsec_<base64>`.
 * The signed content is `<id>.<timestamp>.<raw body>`; the header holds space-separated `v1,<base64>` entries.
 * Rejects stale and far-future timestamps (replay window), and compares in constant time.
 */
export function verifySvix(
  secret: string,
  h: SvixHeaders,
  rawBody: Buffer,
  opts: { toleranceSec?: number; now?: number } = {},
): boolean {
  if (!h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isInteger(ts)) return false;
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (Math.abs(now - ts) > (opts.toleranceSec ?? 300)) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const expected = createHmac('sha256', key)
    .update(`${h.id}.${h.timestamp}.`)
    .update(rawBody)
    .digest();
  return h.signature.split(' ').some((part) => {
    const [version, sig] = part.split(',');
    if (version !== 'v1' || !sig) return false;
    const got = Buffer.from(sig, 'base64');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

export function signSvix(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}
