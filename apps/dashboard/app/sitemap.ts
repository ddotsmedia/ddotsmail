import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { siteLinks } from '../lib/site';
import { PUBLIC_PAGES } from '../lib/public-pages';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get('host');
  const origin = `https://app.${siteLinks(host, process.env.BASE_DOMAIN).base}`;
  return PUBLIC_PAGES.map((p) => ({ url: `${origin}${p.path === '/' ? '' : p.path}` }));
}
