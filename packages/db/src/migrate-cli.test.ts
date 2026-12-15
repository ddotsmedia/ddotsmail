import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationStatus } from './migrate-status.js';
import { createTestDb, type TestDb } from './testing.js';

let t: TestDb;
const ADMIN =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@127.0.0.1:4510/postgres';
const emptyDb = `ddotmail_cli_${Date.now().toString(36)}`;
beforeAll(async () => {
  // The CLI runs from compiled output, like in the production image.
  const b = spawnSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json'], { encoding: 'utf8' });
  if (b.status !== 0) throw new Error(b.stdout + b.stderr);
  t = await createTestDb(); // also creates the roles
  const c = new pg.Client({ connectionString: ADMIN });
  await c.connect();
  await c.query(`create database ${emptyDb} owner ddotmail_owner`);
  await c.end();
}, 120_000);
afterAll(async () => {
  await t?.close();
  const c = new pg.Client({ connectionString: ADMIN });
  await c.connect();
  await c.query(`drop database if exists ${emptyDb} with (force)`);
  await c.end();
});

const cli = (url: string, ...args: string[]) =>
  spawnSync('node', ['dist/migrate-cli.js', ...args], {
    env: { ...process.env, MIGRATION_DATABASE_URL: url },
    encoding: 'utf8',
  });
const urlFor = (db: string) => {
  const u = new URL(ADMIN);
  u.username = 'ddotmail_owner';
  u.password = new URL(t.ownerUrl).password;
  u.pathname = `/${db}`;
  return u.toString();
};

describe('migration cli', () => {
  it('reports a fully migrated database as having nothing pending', async () => {
    const pool = new pg.Pool({ connectionString: t.ownerUrl });
    const s = await migrationStatus(pool);
    await pool.end();
    expect(s.pending).toEqual([]);
    expect(s.applied).toBe(s.total);
  });
  it('--status changes nothing, a normal run applies everything, a second run is a no-op', async () => {
    const url = urlFor(emptyDb);
    const status = cli(url, '--status');
    expect(status.status, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout.trim().split('\n')[0]!).applied).toBe(0);
    const run = cli(url);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain('migrations.applied');
    const again = cli(url);
    expect(again.status).toBe(0);
    expect(again.stdout).not.toContain('migrations.applied');
  }, 60_000);

  it('refuses to run without a connection string', () => {
    const r = spawnSync('node', ['dist/migrate-cli.js'], {
      env: { ...process.env, MIGRATION_DATABASE_URL: '' },
      encoding: 'utf8',
    });
    expect(r.status).toBe(2);
  });
});
