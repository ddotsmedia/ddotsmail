import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // An idle client can be dropped by the server (restart, failover, test teardown). Without a listener
  // node-pg rethrows that as an uncaught exception and kills the process; the pool replaces the client.
  pool.on('error', (e) => console.error('[db] idle client error:', e.message));
  return pool;
}

export function createDb(pool: pg.Pool): Db {
  return drizzle(pool, { schema });
}
