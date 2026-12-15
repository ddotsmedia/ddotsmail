import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGES, contactEmail } from './public-pages';
import { checkStatus } from './status';

const appDir = new URL('../app/', import.meta.url);

describe('public pages', () => {
  it('every listed page has a page file', () => {
    for (const p of PUBLIC_PAGES) {
      const file = p.path === '/' ? 'page.tsx' : `(site)${p.path}/page.tsx`;
      expect(existsSync(new URL(file, appDir)), p.path).toBe(true);
    }
  });
  it('paths are unique', () => {
    expect(new Set(PUBLIC_PAGES.map((p) => p.path)).size).toBe(PUBLIC_PAGES.length);
  });
});

describe('contactEmail', () => {
  it('uses CONTACT_EMAIL when valid', () => {
    expect(contactEmail('acme.dev', 'help@acme.dev')).toBe('help@acme.dev');
  });
  it('falls back to support@base for empty or junk values', () => {
    for (const v of [undefined, '', 'nope', 'a@b', '"x"@y.com', 'x@y.com<script>'])
      expect(contactEmail('acme.dev', v)).toBe('support@acme.dev');
  });
});

describe('checkStatus', () => {
  const ok = async () => new Response('{}', { status: 200 });
  it('reports the API up when readyz is 200', async () => {
    const r = await checkStatus('http://api', ok);
    expect(r.find((c) => c.name === 'Email API')?.state).toBe('up');
  });
  it('reports down on non-2xx or network error', async () => {
    const bad = async () => new Response('', { status: 503 });
    const boom = async () => {
      throw new Error('ECONNREFUSED');
    };
    expect((await checkStatus('http://api', bad))[1]?.state).toBe('down');
    expect((await checkStatus('http://api', boom))[1]?.state).toBe('down');
  });
  it('calls readyz on the given base', async () => {
    let seen = '';
    await checkStatus('http://api:4500/', async (u) => {
      seen = u;
      return new Response('{}');
    });
    expect(seen).toBe('http://api:4500/readyz');
  });
});
