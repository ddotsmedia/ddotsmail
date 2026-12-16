import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../app/(site)/legal/', import.meta.url);

describe('legal pages', () => {
  for (const dir of readdirSync(root)) {
    const src = readFileSync(new URL(`${dir}/page.tsx`, root), 'utf8');
    // Bracketed placeholders such as [legal entity name] may only ship under the draft banner.
    const placeholders = [...src.matchAll(/\[[A-Za-z][^\]\n]*\]/g)]
      .map((m) => m[0])
      .filter(
        (p) => !/^\[(date|key)\]$/.test(p) && !p.includes('Props') && !p.includes('Metadata'),
      );
    it(`${dir}: placeholders only appear under the draft notice`, () => {
      if (placeholders.length) expect(src).toContain('<LegalDraftNotice />');
    });
    it(`${dir}: no unfilled [date] placeholder`, () => {
      expect(src).not.toContain('[date]');
    });
  }
});
