import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGES, contactEmail } from './public-pages';
import { config as proxyConfig } from '../proxy';
import { breadcrumbLd, faqLd, isAliasHost, ldJson, pageMetadata, siteOrigin } from './seo';
import { llmsTxt, securityTxt } from './text-files';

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

describe('canonical host', () => {
  it('the proxy covers every public page', () => {
    const m = proxyConfig.matcher;
    for (const p of PUBLIC_PAGES) {
      const covered =
        m.includes(p.path) ||
        m.some((x) => x.endsWith('/:path*') && p.path.startsWith(x.slice(0, -7)));
      expect(covered, p.path).toBe(true);
    }
  });
  it('treats app., www. and admin. as aliases of the bare domain', () => {
    for (const h of ['app.ddotsmail.com', 'www.ddotsmail.com', 'ADMIN.ddotsmail.com:443'])
      expect(isAliasHost(h)).toBe(true);
    for (const h of ['ddotsmail.com', 'localhost:4501', '127.0.0.1', null, 'api.ddotsmail.com'])
      expect(isAliasHost(h)).toBe(false);
  });
  it('canonical origin is the bare domain', () => {
    expect(siteOrigin('app.example.org')).toBe('https://example.org');
    expect(siteOrigin('localhost')).toBe('https://ddotsmail.com');
  });
  it('page metadata carries a canonical, Open Graph and a large Twitter card', () => {
    const m = pageMetadata({ path: '/pricing', title: 'Pricing', description: 'd' });
    expect(m.alternates?.canonical).toBe('/pricing');
    expect(m.openGraph).toMatchObject({
      url: '/pricing',
      title: 'Pricing · DdotsMail',
      siteName: 'DdotsMail',
    });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image' });
  });
});

describe('structured data', () => {
  it('escapes < so the JSON cannot close its script tag', () => {
    const out = ldJson([faqLd([['</script><b>?', 'a']])]);
    expect(out).not.toContain('</script>');
    expect(JSON.parse(out)['@graph'][0].mainEntity[0].name).toBe('</script><b>?');
  });
  it('breadcrumbs use absolute canonical URLs', () => {
    const b = breadcrumbLd(
      [
        { name: 'Home', path: '/' },
        { name: 'Pricing', path: '/pricing' },
      ],
      'https://x.dev',
    );
    expect((b.itemListElement as { item: string }[]).map((i) => i.item)).toEqual([
      'https://x.dev',
      'https://x.dev/pricing',
    ]);
  });
});

describe('text files', () => {
  it('security.txt has a contact and an expiry one year out', () => {
    const t = securityTxt(new Date('2026-01-01T00:00:00Z'), 'https://x.dev');
    expect(t).toMatch(/^Contact: mailto:\S+@\S+$/m);
    expect(t).toContain('Expires: 2027-01-01T00:00:00Z');
    expect(t).toContain('Canonical: https://x.dev/.well-known/security.txt');
  });
  it('llms.txt starts with the product name and a summary', () => {
    const t = llmsTxt('https://x.dev');
    expect(t.startsWith('# DdotsMail\n\n> ')).toBe(true);
    expect(t).toContain('https://x.dev/docs/quickstart.html');
  });
});

describe('guides', () => {
  it('has unique slugs and content for each guide', async () => {
    const { GUIDES } = await import('./guides');
    expect(new Set(GUIDES.map((g) => g.slug)).size).toBe(GUIDES.length);
    for (const g of GUIDES) {
      const blocks = g.blocks('https://api.example.com', 'smtp.example.com');
      expect(blocks.length, g.slug).toBeGreaterThan(0);
    }
  });
  it('shows the configured hosts in the SMTP guide', async () => {
    const { guideBySlug } = await import('./guides');
    const text = JSON.stringify(guideBySlug('smtp')!.blocks('https://api.x.dev', 'smtp.x.dev'));
    expect(text).toContain('smtp.x.dev');
  });
});
