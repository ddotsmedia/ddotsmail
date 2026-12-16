import path from 'node:path';
import type { NextConfig } from 'next';

// Rewrites are fixed at build time (the Dockerfile passes both addresses as build args).
const api = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4500';
const docs = process.env.DOCS_INTERNAL_URL ?? 'http://127.0.0.1:4505';
const dev = process.env.NODE_ENV !== 'production';

/**
 * Content Security Policy. Next.js inlines small bootstrap scripts, so script-src needs 'unsafe-inline'
 * (nonces would force every page to render per request and lose static caching). Everything is
 * same-origin: no third-party scripts, fonts, frames or connections.
 */
export const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? ' ws:' : ''}`,
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Content-Security-Policy', value: csp },
  {
    key: 'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Static pages: s-maxage=3600 (revalidate) and stale-while-revalidate for one more day.
  expireTime: 3600 + 86400,
  // Monorepo: trace files from the repo root so the standalone output is self-contained.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async redirects() {
    // The docs use relative links between .html pages, so the docs home is /docs/index.html.
    return [{ source: '/docs', destination: '/docs/index.html', permanent: true }];
  },
  async rewrites() {
    return [
      // The browser only talks to the dashboard origin; /api/* is proxied to the API (same-origin cookies, no CORS).
      { source: '/api/:path*', destination: `${api}/:path*` },
      // The static docs site is served under the main domain at /docs.
      { source: '/docs/:path*', destination: `${docs}/:path*` },
    ];
  },
};
export default config;
