import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/seo';

export const revalidate = 3600;

/** One canonical host: the sitemap is always on the bare domain. App screens carry a noindex tag. */
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/orgs', '/admin', '/account', '/api/'] },
    sitemap: [`${origin}/sitemap.xml`, `${origin}/docs/sitemap.xml`],
    host: origin,
  };
}
