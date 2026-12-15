import path from 'node:path';
import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4500';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Monorepo: trace files from the repo root so the standalone output is self-contained.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // The browser only talks to the dashboard origin; /api/* is proxied to the API (same-origin cookies, no CORS).
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/:path*` }];
  },
};
export default config;
