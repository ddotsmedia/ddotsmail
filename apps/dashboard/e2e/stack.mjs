// Starts a throwaway Postgres database, the built API (:4500) and the built dashboard (:4501) for Playwright.
// Requires: pnpm build (api + dashboard) and a dev Postgres (TEST_DATABASE_ADMIN_URL or the compose dev stack).
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync, cpSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createTestDb } from '@ddotmail/db/testing';

const here = path.dirname(fileURLToPath(import.meta.url));
const statePath = path.join(here, '.state.json');
const db = await createTestDb();
writeFileSync(statePath, JSON.stringify({ ownerUrl: db.ownerUrl }));

const env = {
  ...process.env,
  DATABASE_URL: db.appUrl,
  // Same throwaway database, BYPASSRLS role (admin panel).
  DATABASE_ADMIN_URL: db.appUrl.replace('ddotmail_app:', 'ddotmail_admin:'),
  PLATFORM_ADMIN_EMAILS: 'e2e-admin@example.com',
  ADMIN_REQUIRE_2FA: 'true',
  API_PORT: '4500',
  DOCS_INTERNAL_URL: 'http://127.0.0.1:4505',
  API_PUBLIC_URL: 'http://localhost:4501',
  DASHBOARD_PUBLIC_URL: 'http://localhost:4501',
  AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-e2e-1234',
  NEXT_TELEMETRY_DISABLED: '1',
};
const api = spawn('node', ['dist/main.js'], {
  cwd: path.join(here, '../../api'),
  env,
  stdio: 'inherit',
});
// output: 'standalone' needs the static assets next to the server.
const dash = path.join(here, '..');
cpSync(
  path.join(dash, '.next/static'),
  path.join(dash, '.next/standalone/apps/dashboard/.next/static'),
  { recursive: true },
);
cpSync(path.join(dash, 'public'), path.join(dash, '.next/standalone/apps/dashboard/public'), {
  recursive: true,
});
// Static docs (built by apps/docs) on :4505, proxied by the dashboard at /docs.
const docsDir = path.join(here, '../../docs/dist');
if (!existsSync(docsDir))
  throw new Error('build the docs first: pnpm --filter @ddotmail/docs build');
const docs = createServer((req, res) => {
  const name = path.basename(new URL(req.url ?? '/', 'http://x').pathname) || 'index.html';
  const file = path.join(docsDir, name);
  if (!existsSync(file)) return void res.writeHead(404).end();
  const type = name.endsWith('.xml')
    ? 'application/xml'
    : name.endsWith('.json')
      ? 'application/json'
      : 'text/html';
  res.writeHead(200, { 'content-type': type }).end(readFileSync(file));
}).listen(4505, '127.0.0.1');
const web = spawn('node', ['.next/standalone/apps/dashboard/server.js'], {
  cwd: dash,
  env: { ...env, PORT: '4501', HOSTNAME: '127.0.0.1' },
  stdio: 'inherit',
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  api.kill();
  web.kill();
  docs.close();
  try {
    await db.close();
  } catch (e) {
    console.error('e2e cleanup failed:', e.message);
  }
  rmSync(statePath, { force: true });
  process.exit(0);
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, shutdown);
for (const p of [api, web]) p.on('exit', () => void shutdown());
