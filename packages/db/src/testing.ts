import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createDb, createPool, type Db } from './client.js';
import { runMigrations } from './migrate.js';

/** Superuser URL of a THROWAWAY dev Postgres. Defaults to the compose dev instance. */
export const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://ddotmail:ddotmail@127.0.0.1:4510/postgres';

const ROLE_PASSWORD = 'ddotmail_test_pw';

export type TestDb = {
  name: string;
  owner: Db;
  app: Db;
  admin: Db;
  appUrl: string;
  ownerUrl: string;
  close(): Promise<void>;
};

async function ensureRoles(c: pg.Client): Promise<void> {
  const roles: [string, string][] = [
    ['ddotmail_owner', 'LOGIN CREATEDB NOBYPASSRLS'],
    ['ddotmail_app', 'LOGIN NOBYPASSRLS NOSUPERUSER'],
    ['ddotmail_admin', 'LOGIN BYPASSRLS NOSUPERUSER'],
  ];
  // Test files run in parallel and roles are cluster-wide: serialize with an advisory lock.
  await c.query('select pg_advisory_lock(727001)');
  try {
    await createRoles(c, roles);
  } finally {
    await c.query('select pg_advisory_unlock(727001)');
  }
}

async function createRoles(c: pg.Client, roles: [string, string][]): Promise<void> {
  for (const [name, attrs] of roles) {
    const { rowCount } = await c.query('select 1 from pg_roles where rolname = $1', [name]);
    if (rowCount) await c.query(`alter role ${name} ${attrs} password '${ROLE_PASSWORD}'`);
    else await c.query(`create role ${name} ${attrs} password '${ROLE_PASSWORD}'`);
  }
}

/** Creates a uniquely named throwaway database, migrates it as owner, returns per-role handles. */
export async function createTestDb(): Promise<TestDb> {
  const root = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await root.connect();
  } catch (e) {
    throw new Error(
      `Test Postgres unreachable at TEST_DATABASE_ADMIN_URL (${(e as Error).message}). ` +
        'Start the dev stack (docker compose -p ddotmail -f compose.dev.yml up -d) or set TEST_DATABASE_ADMIN_URL.',
    );
  }
  const name = `ddotmail_test_${randomBytes(6).toString('hex')}`;
  await ensureRoles(root);
  await root.query(`create database ${name} owner ddotmail_owner`);
  await root.end();

  const url = (role: string) => {
    const u = new URL(ADMIN_URL);
    u.username = role;
    u.password = ROLE_PASSWORD;
    u.pathname = `/${name}`;
    return u.toString();
  };
  const ownerPool = createPool(url('ddotmail_owner'), 4);
  const appPool = createPool(url('ddotmail_app'), 6);
  const adminPool = createPool(url('ddotmail_admin'), 4);
  const owner = createDb(ownerPool);
  await runMigrations(owner);

  return {
    name,
    owner,
    app: createDb(appPool),
    admin: createDb(adminPool),
    appUrl: url('ddotmail_app'),
    ownerUrl: url('ddotmail_owner'),
    async close() {
      await Promise.all([ownerPool.end(), appPool.end(), adminPool.end()]);
      const c = new pg.Client({ connectionString: ADMIN_URL });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
}
