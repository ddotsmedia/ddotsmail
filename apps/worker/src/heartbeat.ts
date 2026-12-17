import { sql, type Db } from '@ddotmail/db';

/** Settings key the API reads to tell whether a worker is alive (see api/admin/service-health.ts). */
export const HEARTBEAT_KEY = 'worker_heartbeat';

export type HeartbeatInfo = {
  /** Whether the own (direct MX) delivery path is enabled. */
  direct: boolean;
  /** Names of the delivery paths this worker can use. Names only, never credentials. */
  providers: string[];
};

/**
 * Records "this worker is alive" using the database clock (updated_at), so API and worker clock
 * skew cannot fake or hide an outage. Contains no tenant data or secrets.
 */
export async function writeHeartbeat(db: Pick<Db, 'execute'>, info: HeartbeatInfo): Promise<void> {
  const value = JSON.stringify(info);
  await db.execute(
    sql`insert into platform_settings (key, value, updated_at) values (${HEARTBEAT_KEY}, ${value}::jsonb, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`,
  );
}
