#!/usr/bin/env node
// One-shot migration runner for deployments.
//   node dist/migrate-cli.js --status   read-only: list pending migrations
//   node dist/migrate-cli.js            apply pending migrations
// Connects with MIGRATION_DATABASE_URL, which must be the ddotmail_owner role. Never the app role.
import { createDb, createPool } from './client.js';
import { runMigrations } from './migrate.js';
import { migrationStatus } from './migrate-status.js';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is required (ddotmail_owner connection string)');
  process.exit(2);
}
const pool = createPool(url, 2);
try {
  const before = await migrationStatus(pool);
  console.log(JSON.stringify({ event: 'migrations.status', ...before }));
  if (!process.argv.includes('--status') && before.pending.length) {
    await runMigrations(createDb(pool));
    console.log(JSON.stringify({ event: 'migrations.applied', applied: before.pending }));
  }
} catch (e) {
  console.error('migration failed:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
