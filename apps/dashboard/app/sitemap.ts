import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/seo';
import { PUBLIC_PAGES } from '../lib/public-pages';

export const revalidate = 3600;

/** Marketing and legal pages on the canonical host. The docs publish their own sitemap at /docs/sitemap.xml. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  return PUBLIC_PAGES.map((p) => ({
    url: `${origin}${p.path === '/' ? '' : p.path}`,
    changeFrequency: p.path === '/status' ? 'always' : p.group === 'legal' ? 'yearly' : 'weekly',
    priority: p.path === '/' ? 1 : p.group === 'legal' ? 0.3 : 0.7,
  }));
}
