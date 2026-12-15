import { lookup } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';

export class UnsafeDestinationError extends Error {
  constructor(readonly reason: string) {
    super(`blocked destination: ${reason}`);
  }
}

const V4_BLOCKS: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const v4num = (ip: string) => ip.split('.').reduce((a, o) => a * 256 + Number(o), 0);

export function isBlockedV4(ip: string): boolean {
  const n = v4num(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    return n >= v4num(base) && n < v4num(base) + size;
  });
}

/** Parses any valid IPv6 text form into 16 bytes (handles `::` and an embedded dotted IPv4 tail). */
export function parseV6(ip: string): number[] | null {
  let s = ip.split('%')[0]!;
  let tail: number[] = [];
  const m = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    if (!isIPv4(m[1]!)) return null;
    const o = m[1]!.split('.').map(Number);
    tail = [(o[0]! << 8) | o[1]!, (o[2]! << 8) | o[3]!];
    s = s.slice(0, -m[1]!.length) + '0:0';
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (h: string) => (h === '' ? [] : h.split(':').map((g) => parseInt(g, 16)));
  const head = toGroups(halves[0]!);
  const rest = halves.length === 2 ? toGroups(halves[1]!) : [];
  const groups =
    halves.length === 2
      ? [...head, ...Array(8 - head.length - rest.length).fill(0), ...rest]
      : head;
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff))
    return null;
  if (tail.length) groups.splice(6, 2, ...tail);
  return groups.flatMap((g) => [g >> 8, g & 255]);
}

export function isBlockedV6(ip: string): boolean {
  const b = parseV6(ip);
  if (!b) return true; // unparseable: fail closed
  const v4 = (o: number[]) => isBlockedV4(o.join('.'));
  const allZeroUntil = (n: number) => b.slice(0, n).every((x) => x === 0);
  if (allZeroUntil(15) && (b[15] === 0 || b[15] === 1)) return true; // :: and ::1
  if (allZeroUntil(10) && b[10] === 0xff && b[11] === 0xff) return v4(b.slice(12)); // ::ffff:a.b.c.d
  if (allZeroUntil(12)) return true; // IPv4-compatible (deprecated)
  if (
    b[0] === 0 &&
    b[1] === 0x64 &&
    b[2] === 0xff &&
    b[3] === 0x9b &&
    b.slice(4, 12).every((x) => x === 0)
  )
    return v4(b.slice(12)); // 64:ff9b::/96 NAT64
  if ((b[0]! & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return true; // fe80::/10 link local
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0xc0) return true; // fec0::/10 site local
  if (b[0] === 0xff) return true; // multicast
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // documentation
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true; // teredo
  if (b[0] === 0x20 && b[1] === 0x02) return v4(b.slice(2, 6)); // 6to4
  return false;
}

export const isBlockedIp = (ip: string) =>
  isIPv4(ip) ? isBlockedV4(ip) : isIPv6(ip) ? isBlockedV6(ip) : true;

export type Resolver = (host: string) => Promise<{ address: string; family: 4 | 6 }[]>;
const systemResolver: Resolver = async (host) =>
  (await lookup(host, { all: true })).map((a) => ({
    address: a.address,
    family: a.family as 4 | 6,
  }));

export type SafeTarget = { url: URL; address: string; family: 4 | 6 };

/**
 * Validates a customer-supplied URL and resolves it. Every resolved address must be public; the caller
 * connects to the returned address (pinning), so a second DNS lookup cannot rebind to an internal host.
 */
export async function resolveSafeTarget(
  raw: string,
  opts: { allowHttp?: boolean; resolve?: Resolver } = {},
): Promise<SafeTarget> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeDestinationError('invalid_url');
  }
  if (url.protocol !== 'https:' && !(opts.allowHttp && url.protocol === 'http:'))
    throw new UnsafeDestinationError('scheme');
  if (url.username || url.password) throw new UnsafeDestinationError('credentials_in_url');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new UnsafeDestinationError('no_host');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  )
    throw new UnsafeDestinationError('internal_hostname');
  if (isIPv4(host) || isIPv6(host)) {
    if (isBlockedIp(host)) throw new UnsafeDestinationError('private_address');
    return { url, address: host, family: isIPv4(host) ? 4 : 6 };
  }
  if (!host.includes('.')) throw new UnsafeDestinationError('internal_hostname');
  let addrs: Awaited<ReturnType<Resolver>>;
  try {
    addrs = await (opts.resolve ?? systemResolver)(host);
  } catch {
    throw new UnsafeDestinationError('dns_failure');
  }
  if (addrs.length === 0) throw new UnsafeDestinationError('dns_failure');
  if (addrs.some((a) => isBlockedIp(a.address)))
    throw new UnsafeDestinationError('private_address');
  return { url, address: addrs[0]!.address, family: addrs[0]!.family };
}

/** Cheap synchronous check used when an endpoint is registered (DNS is checked again at delivery time). */
export async function validateEndpointUrl(
  raw: string,
  opts: { allowHttp?: boolean; resolve?: Resolver } = {},
) {
  await resolveSafeTarget(raw, opts);
}
