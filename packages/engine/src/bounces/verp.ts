import { createHmac, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sig = (hex: string, secret: string) =>
  createHmac('sha256', `verp:${secret}`)
    .update(hex)
    .digest('base64url')
    .slice(0, 12)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, 'x');

/**
 * Per-recipient envelope sender (VERP): `b-<recipient id>-<signature>@<bounce domain>`. A bounce sent
 * to it names exactly one recipient, even when the receiver's report is malformed. The signature
 * stops forged bounces from suppressing addresses.
 */
export function verpAddress(recipientId: string, secret: string, bounceDomain: string): string {
  const hex = recipientId.toLowerCase().replace(/-/g, '');
  return `b-${hex}-${sig(hex, secret)}@${bounceDomain}`;
}

/** Recipient id from a VERP address, or null when it is not ours or the signature is wrong. */
export function parseVerp(address: string, secret: string, bounceDomain: string): string | null {
  const m = /^b-([0-9a-f]{32})-([0-9a-z]{12})@(.+)$/i.exec(address.trim());
  if (!m || m[3]!.toLowerCase() !== bounceDomain.toLowerCase()) return null;
  const hex = m[1]!.toLowerCase();
  const want = Buffer.from(sig(hex, secret));
  const got = Buffer.from(m[2]!.toLowerCase());
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID.test(id) ? id : null;
}
