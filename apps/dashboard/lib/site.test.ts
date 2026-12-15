import { describe, expect, it } from 'vitest';
import { siteLinks } from './site';

describe('siteLinks', () => {
  it('uses the root domain as is', () => {
    expect(siteLinks('ddotsmail.com')).toEqual({
      base: 'ddotsmail.com',
      docs: 'https://ddotsmail.com/docs',
      api: 'https://api.ddotsmail.com',
      smtp: 'smtp.ddotsmail.com',
    });
  });
  it('strips app, www and admin prefixes', () => {
    expect(siteLinks('app.example.org').base).toBe('example.org');
    expect(siteLinks('WWW.Example.org').base).toBe('example.org');
    expect(siteLinks('admin.example.org').base).toBe('example.org');
  });
  it('falls back for ports, IPs, localhost and junk', () => {
    for (const h of ['127.0.0.1:4501', 'localhost', '10.0.0.1', '', null, 'a"b.com', 'x.com:443'])
      expect(siteLinks(h, 'acme.dev').base).toBe('acme.dev');
    expect(siteLinks(undefined, 'not a domain').base).toBe('ddotsmail.com');
  });
});
