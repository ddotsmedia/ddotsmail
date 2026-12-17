/** Read-only DNS lookups behind the free SPF / DKIM / DMARC / MX checker. */
import { promises as dns } from 'node:dns';

export type Resolver = {
  resolveTxt(name: string): Promise<string[][]>;
  resolveMx(name: string): Promise<{ exchange: string; priority: number }[]>;
};

export type Check = { status: 'pass' | 'warn' | 'fail'; records: string[]; notes: string[] };
export type DnsReport = {
  domain: string;
  spf: Check;
  dmarc: Check;
  mx: Check;
  dkim: Check | null;
};

const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/i;

/** Returns a normalized domain, or null when it is not a plain public-looking hostname. */
export function parseDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/\.$/, '');
  if (d.length < 4 || d.length > 253 || !d.includes('.')) return null;
  const labels = d.split('.');
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!/^[a-z]{2,63}$/.test(labels[labels.length - 1]!)) return null; // rules out IP addresses
  return d;
}

export function parseSelector(input: string | null | undefined): string | null {
  const s = (input ?? '').trim().toLowerCase();
  return s && s.length <= 63 && LABEL.test(s) ? s : null;
}

async function txt(r: Resolver, name: string): Promise<string[]> {
  try {
    return (await r.resolveTxt(name)).map((parts) => parts.join(''));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') return [];
    throw e;
  }
}

export function checkSpf(records: string[]): Check {
  const spf = records.filter((r) => /^v=spf1(\s|$)/i.test(r));
  const notes: string[] = [];
  if (spf.length === 0) return { status: 'fail', records: [], notes: ['No SPF record found.'] };
  if (spf.length > 1)
    return {
      status: 'fail',
      records: spf,
      notes: ['More than one SPF record. A domain must publish exactly one; merge them.'],
    };
  const rec = spf[0]!;
  const lookups = (rec.match(/\b(include:|a\b|mx\b|ptr\b|exists:|redirect=)/gi) ?? []).length;
  if (lookups > 10) notes.push(`About ${lookups} DNS-lookup terms; SPF allows at most 10.`);
  if (/\+all\b/i.test(rec) || /\s\?all\b/i.test(rec))
    notes.push('The record allows any sender. Use ~all or -all.');
  if (!/[~-]all\b/i.test(rec) && !/redirect=/i.test(rec))
    notes.push('No ~all or -all ending found.');
  return { status: notes.length ? 'warn' : 'pass', records: spf, notes };
}

export function checkDmarc(records: string[]): Check {
  const d = records.filter((r) => /^v=DMARC1\s*;?/i.test(r));
  if (d.length === 0)
    return { status: 'fail', records: [], notes: ['No DMARC record found at _dmarc.'] };
  if (d.length > 1)
    return { status: 'fail', records: d, notes: ['More than one DMARC record; keep one.'] };
  const rec = d[0]!;
  const policy = /(?:^|;)\s*p\s*=\s*(none|quarantine|reject)/i.exec(rec)?.[1]?.toLowerCase();
  const notes: string[] = [];
  if (!policy) return { status: 'fail', records: d, notes: ['The record has no valid p= policy.'] };
  if (policy === 'none')
    notes.push('Policy is none (monitoring only). Tighten it once reports look clean.');
  if (!/\brua\s*=/i.test(rec))
    notes.push('No rua= address, so you will not receive aggregate reports.');
  return { status: notes.length ? 'warn' : 'pass', records: d, notes };
}

export function checkDkim(records: string[]): Check {
  const k = records.filter((r) => /v=DKIM1/i.test(r) || /\bp=/i.test(r));
  if (k.length === 0)
    return { status: 'fail', records: [], notes: ['No DKIM key found for this selector.'] };
  const rec = k[0]!;
  const p = /\bp=([^;\s]*)/i.exec(rec)?.[1];
  if (p === '') return { status: 'fail', records: k, notes: ['The key is empty (revoked).'] };
  return { status: 'pass', records: k, notes: [] };
}

export async function runDnsCheck(
  domain: string,
  selector: string | null,
  r: Resolver = dns,
): Promise<DnsReport> {
  const [spfRaw, dmarcRaw, mxRaw, dkimRaw] = await Promise.all([
    txt(r, domain),
    txt(r, `_dmarc.${domain}`),
    r.resolveMx(domain).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOTFOUND' || e.code === 'ENODATA') return [];
      throw e;
    }),
    selector ? txt(r, `${selector}._domainkey.${domain}`) : Promise.resolve(null),
  ]);
  const mxRecords = [...mxRaw]
    .sort((a, b) => a.priority - b.priority)
    .map((m) => `${m.priority} ${m.exchange}`);
  return {
    domain,
    spf: checkSpf(spfRaw),
    dmarc: checkDmarc(dmarcRaw),
    mx: {
      status: mxRecords.length ? 'pass' : 'warn',
      records: mxRecords,
      notes: mxRecords.length
        ? []
        : ['No MX records. The domain cannot receive replies or bounces.'],
    },
    dkim: dkimRaw ? checkDkim(dkimRaw) : null,
  };
}

/** Fixed-window limiter, per key, kept in memory (one dashboard process). */
export function makeLimiter(max: number, windowMs: number, now = () => Date.now()) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string): boolean => {
    const t = now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.reset <= t) {
      hits.set(key, { n: 1, reset: t + windowMs });
      return true;
    }
    h.n += 1;
    return h.n <= max;
  };
}
