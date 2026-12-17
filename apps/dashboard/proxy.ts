import { NextResponse, type NextRequest } from 'next/server';
import { isAliasHost, siteOrigin } from './lib/seo';

/**
 * One canonical host for the public site. app./www./admin. keep serving the dashboard, but marketing
 * pages, the sitemap and robots.txt there redirect permanently (301) to the bare domain.
 */
export function proxy(req: NextRequest) {
  if (!isAliasHost(req.headers.get('host'))) return NextResponse.next();
  const url = new URL(req.nextUrl.pathname + req.nextUrl.search, siteOrigin());
  return NextResponse.redirect(url, 301);
}

// Keep in sync with PUBLIC_PAGES (lib/public-pages.ts); a test checks it.
export const config = {
  matcher: [
    '/',
    '/features',
    '/pricing',
    '/tools/:path*',
    '/guides/:path*',
    '/guides',
    '/changelog',
    '/status',
    '/about',
    '/contact',
    '/security',
    '/legal/:path*',
    '/docs/:path*',
    '/docs',
    '/sitemap.xml',
    '/robots.txt',
    '/llms.txt',
  ],
};
