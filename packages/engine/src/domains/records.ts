import { generateKeyPairSync } from 'node:crypto';
import { domainToASCII } from 'node:url';
import { isIP } from 'node:net';

export class InvalidDomainError extends Error {}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Lowercase A-label form of a user-supplied domain, or throws. IP literals, single labels and URLs are rejected. */
export function normalizeDomain(input: string): string {
  const raw = input.trim().replace(/\.$/, '');
  if (!raw || /[\s/@:?#\\]/.test(raw)) throw new InvalidDomainError('not a domain name');
  if (isIP(raw)) throw new InvalidDomainError('IP addresses are not allowed');
  const ascii = domainToASCII(raw.toLowerCase());
  if (!ascii || ascii.length > 253) throw new InvalidDomainError('not a valid domain name');
  const labels = ascii.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels.at(-1)!))
    throw new InvalidDomainError('not a valid domain name');
  return ascii;
}

/** Domain of a `from` header value (`a@b.com` or `Name <a@b.com>`), lowercased; null when unparseable. */
export function fromDomain(from: string): string | null {
  const m = /<([^<>]+)>\s*$/.exec(from);
  const addr = (m ? m[1]! : from).trim();
  const at = addr.lastIndexOf('@');
  if (at < 1) return null;
  const d = addr.slice(at + 1).toLowerCase();
  return d || null;
}

export function generateDkim(): { publicKey: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export type RecordSpec = {
  purpose: 'ownership' | 'spf' | 'dkim' | 'dmarc';
  type: 'TXT';
  host: string;
  expectedValue: string;
  required: boolean;
};

export function buildRecords(d: {
  name: string;
  token: string;
  selector: string;
  publicKey: string;
  baseDomain: string;
}): RecordSpec[] {
  return [
    {
      purpose: 'ownership',
      type: 'TXT',
      host: `_ddotmail-verify.${d.name}`,
      expectedValue: `ddotmail-verification=${d.token}`,
      required: true,
    },
    {
      purpose: 'spf',
      type: 'TXT',
      host: d.name,
      expectedValue: `v=spf1 include:spf.${d.baseDomain} ~all`,
      required: true,
    },
    {
      purpose: 'dkim',
      type: 'TXT',
      host: `${d.selector}._domainkey.${d.name}`,
      expectedValue: `v=DKIM1; k=rsa; p=${d.publicKey}`,
      required: true,
    },
    {
      purpose: 'dmarc',
      type: 'TXT',
      host: `_dmarc.${d.name}`,
      expectedValue: `v=DMARC1; p=none`,
      required: false,
    },
  ];
}

const tags = (v: string) =>
  Object.fromEntries(
    v
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const i = p.indexOf('=');
        return i < 0
          ? [p, '']
          : [p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).replace(/\s+/g, '')];
      }),
  ) as Record<string, string>;

/** Does one observed TXT value satisfy the expectation for this purpose? */
export function recordMatches(
  spec: Pick<RecordSpec, 'purpose' | 'expectedValue'>,
  observed: string,
): boolean {
  const o = observed.trim();
  switch (spec.purpose) {
    case 'ownership':
      return o === spec.expectedValue;
    case 'spf': {
      if (!/^v=spf1(\s|$)/i.test(o)) return false;
      const include = /include:(\S+)/i.exec(spec.expectedValue)![1]!.toLowerCase();
      return o
        .toLowerCase()
        .split(/\s+/)
        .some((t) => t.replace(/^[+]/, '') === `include:${include}`);
    }
    case 'dkim': {
      const want = tags(spec.expectedValue);
      const got = tags(o);
      return got.v === 'DKIM1' && got.p === want.p && (got.k ?? 'rsa') === 'rsa';
    }
    case 'dmarc':
      return /^v=DMARC1\s*;/i.test(o);
  }
}
