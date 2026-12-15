import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { siteLinks } from '../lib/site';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get('host');
  const origin = `https://app.${siteLinks(host, process.env.BASE_DOMAIN).base}`;
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/orgs', '/api/', '/sign-in'] },
    sitemap: `${origin}/sitemap.xml`,
  };
}
