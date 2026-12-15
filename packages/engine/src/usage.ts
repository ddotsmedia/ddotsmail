import { sql, type Db } from '@ddotmail/db';

export const USAGE_METRICS = [
  'queued',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'failed',
  'suppressed',
] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

const day = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Recomputes daily usage for [fromDay, toDay] (UTC, inclusive) from the append-only event ledger and
 * upserts the totals. It recomputes rather than increments, so running it twice, late events and
 * crashes mid-run all converge on the same numbers. Sandbox environments are not metered.
 * Needs the admin role: tenants can only read usage_records.
 */
export async function rollupUsage(db: Db, fromDay: Date, toDay: Date): Promise<number> {
  const from = day(fromDay);
  const to = day(toDay);
  const res = await db.execute(sql`
    insert into usage_records (id, organization_id, project_id, period, metric, stream, quantity, updated_at)
    select gen_random_uuid(), t.* , now() from (
    select e.organization_id, e.project_id,
           (e.occurred_at at time zone 'UTC')::date as period, e.type as metric, m.stream, count(*) as quantity
      from email_events e
      join email_messages m on m.organization_id = e.organization_id and m.id = e.message_id
      join environments env on env.organization_id = e.organization_id and env.id = e.environment_id
     where env.sandbox = false
       and e.type in (${sql.join(
         USAGE_METRICS.map((m) => sql`${m}`),
         sql`, `,
       )})
       and (e.occurred_at at time zone 'UTC')::date between ${from}::date and ${to}::date
     group by 1, 2, 3, 4, 5
    ) t
    on conflict (organization_id, project_id, period, metric, stream)
    do update set quantity = excluded.quantity, updated_at = now()
    returning 1`);
  return res.rows.length;
}

/** Worker entry: today and the previous two days (late provider events still land on their own day). */
export const rollupRecent = (db: Db, now: Date = new Date()) =>
  rollupUsage(db, new Date(now.getTime() - 2 * 86_400_000), now);
