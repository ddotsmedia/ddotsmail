import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const out = mkdtempSync(join(tmpdir(), 'docs-'));
const build = spawnSync('node', ['build.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, DOCS_OUT: out },
  encoding: 'utf8',
});
const spec = JSON.parse(
  readFileSync(new URL('../../../docs/openapi.json', import.meta.url), 'utf8'),
);
const html = readdirSync(out).filter((f) => f.endsWith('.html'));

describe('docs site', () => {
  it('builds', () => {
    expect(build.stderr).toBe('');
    expect(build.status).toBe(0);
    expect(html.length).toBeGreaterThanOrEqual(10);
  });
  it('never points readers at localhost', () => {
    for (const f of html) expect(readFileSync(join(out, f), 'utf8'), f).not.toMatch(/localhost/i);
    expect(JSON.stringify(spec.servers)).not.toMatch(/localhost/i);
  });
  it('has no broken internal links', () => {
    for (const f of html) {
      const text = readFileSync(join(out, f), 'utf8');
      for (const m of text.matchAll(/href="([^"#:]+?)(?:#[^"]*)?"/g))
        expect(existsSync(join(out, m[1]!)), `${f} -> ${m[1]}`).toBe(true);
    }
  });
  it('gives every page a canonical, a description, Open Graph tags and structured data', () => {
    for (const f of html) {
      const text = readFileSync(join(out, f), 'utf8');
      expect(text, f).toContain(`<link rel="canonical" href="https://ddotsmail.com/docs/${f}">`);
      expect(text, f).toMatch(/<meta name="description" content="[^"]{20,}">/);
      expect(text, f).toContain('property="og:title"');
      expect(text, f).toContain('"@type":"TechArticle"');
    }
    const map = readFileSync(join(out, 'sitemap.xml'), 'utf8');
    for (const f of html) expect(map).toContain(`<loc>https://ddotsmail.com/docs/${f}</loc>`);
  });
  it('documents every API operation', () => {
    const ref = readFileSync(join(out, 'reference.html'), 'utf8');
    for (const item of Object.values<Record<string, { operationId: string }>>(spec.paths))
      for (const op of Object.values(item)) expect(ref).toContain(`id="${op.operationId}"`);
  });
  it('escapes HTML in generated content', () => {
    // The page's own copy-button script is the only other script allowed.
    const ref = readFileSync(join(out, 'reference.html'), 'utf8').replace(
      /<script>document\.querySelectorAll[\s\S]*?<\/script>/,
      '',
    );
    expect(ref).not.toMatch(/<script(?! type="application\/ld\+json">)/i);
  });
});
