import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/seo';
import { PUBLIC_PAGES } from '../lib/public-pages';
import { GUIDES } from '../lib/guides';

export const revalidate = 3600;

/** Marketing and legal pages on the canonical host. The docs publish their own sitemap at /docs/sitemap.xml. */
export default function sitemap(): MetadataRoute.Sitemap {
  type Freq = 'always' | 'yearly' | 'weekly';
  const origin = siteOrigin();
  const guides = GUIDES.map((g) => ({
    url: `${origin}/guides/${g.slug}`,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }));
  return [
    ...PUBLIC_PAGES.map((p) => ({
      url: `${origin}${p.path === '/' ? '' : p.path}`,
      changeFrequency: (p.path === '/status'
        ? 'always'
        : p.group === 'legal'
          ? 'yearly'
          : 'weekly') as Freq,
      priority: p.path === '/' ? 1 : p.group === 'legal' ? 0.3 : 0.7,
    })),
    ...guides,
  ];
}
