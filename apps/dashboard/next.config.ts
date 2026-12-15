import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Monorepo: trace files from the repo root so the standalone output is self-contained.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
};
export default config;
