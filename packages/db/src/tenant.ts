import { sql } from 'drizzle-orm';
import type { Db } from './client.js';

export type TenantContext = { orgId?: string | null; userId?: string | null };
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs fn in a transaction with the tenant context set (transaction-local, so it never leaks
 * across pooled connections). With no context every tenant table reads as empty (deny by default).
 */
export async function withTenant<T>(
  db: Db,
  ctx: TenantContext,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  for (const v of [ctx.orgId, ctx.userId]) {
    if (v != null && !UUID_RE.test(v)) throw new Error('withTenant: ids must be UUIDs');
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${ctx.orgId ?? ''}, true), set_config('app.user_id', ${ctx.userId ?? ''}, true)`,
    );
    return fn(tx);
  });
}
