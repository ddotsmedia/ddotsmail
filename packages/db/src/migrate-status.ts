import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { MIGRATIONS_DIR } from './migrate.js';

export type MigrationStatus = { total: number; applied: number; pending: string[] };

/** Read-only: compares the journal shipped with this build against the database's migration table. */
export async function migrationStatus(pool: pg.Pool): Promise<MigrationStatus> {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const exists = await pool.query(`select to_regclass('drizzle.__drizzle_migrations') as t`);
  const applied = exists.rows[0]?.t
    ? Number(
        (await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations')).rows[0].n,
      )
    : 0;
  return {
    total: journal.entries.length,
    applied,
    pending: journal.entries.slice(applied).map((e) => e.tag),
  };
}
