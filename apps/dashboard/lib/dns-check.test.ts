import { describe, expect, it } from 'vitest';
import {
  checkDmarc,
  checkSpf,
  makeLimiter,
  parseDomain,
  parseSelector,
  runDnsCheck,
} from './dns-check';

describe('parseDomain', () => {
  it('accepts hostnames and rejects junk, IPs and single labels', () => {
    expect(parseDomain(' Example.COM. ')).toBe('example.com');
    for (const v of [
      '',
      'localhost',
      '127.0.0.1',
      'a b.com',
      'x.com/path',
      '-a.com',
      'a..com',
      'x@y.com',
    ])
      expect(parseDomain(v), v).toBeNull();
  });
  it('validates selectors', () => {
    expect(parseSelector('s1')).toBe('s1');
    expect(parseSelector('a.b')).toBeNull();
    expect(parseSelector('')).toBeNull();
  });
});

describe('record checks', () => {
  it('flags missing, duplicate and weak SPF', () => {
    expect(checkSpf([]).status).toBe('fail');
    expect(checkSpf(['v=spf1 -all', 'v=spf1 ~all']).status).toBe('fail');
    expect(checkSpf(['v=spf1 +all']).status).toBe('warn');
    expect(checkSpf(['v=spf1 include:_spf.example.net -all']).status).toBe('pass');
  });
  it('grades DMARC policies', () => {
    expect(checkDmarc([]).status).toBe('fail');
    expect(checkDmarc(['v=DMARC1; p=none']).status).toBe('warn');
    expect(checkDmarc(['v=DMARC1; p=reject; rua=mailto:d@x.com']).status).toBe('pass');
    expect(checkDmarc(['v=DMARC1; rua=mailto:d@x.com']).status).toBe('fail');
  });
});

describe('runDnsCheck', () => {
  const notFound = Object.assign(new Error('nf'), { code: 'ENOTFOUND' });
  it('combines lookups and treats not-found as empty', async () => {
    const r = await runDnsCheck('example.com', 's1', {
      resolveTxt: async (n) => {
        if (n === 'example.com') return [['v=spf1 -all']];
        if (n === 's1._domainkey.example.com') return [['v=DKIM1; k=rsa; p=ABC']];
        throw notFound;
      },
      resolveMx: async () => {
        throw notFound;
      },
    });
    expect(r.spf.status).toBe('pass');
    expect(r.dmarc.status).toBe('fail');
    expect(r.mx.status).toBe('warn');
    expect(r.dkim?.status).toBe('pass');
  });
  it('rethrows resolver failures', async () => {
    await expect(
      runDnsCheck('example.com', null, {
        resolveTxt: async () => {
          throw Object.assign(new Error('x'), { code: 'ETIMEOUT' });
        },
        resolveMx: async () => [],
      }),
    ).rejects.toThrow();
  });
});

describe('limiter', () => {
  it('allows max per window then resets', () => {
    let t = 0;
    const allow = makeLimiter(2, 1000, () => t);
    expect([allow('a'), allow('a'), allow('a')]).toEqual([true, true, false]);
    expect(allow('b')).toBe(true);
    t = 1001;
    expect(allow('a')).toBe(true);
  });
});
