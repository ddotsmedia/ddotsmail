import { sql, type Db } from '@ddotmail/db';

/** Coarse public states. `unknown` means the answer depends on something that is itself down. */
export type HealthState = 'operational' | 'degraded' | 'down' | 'unknown';
export type ServiceComponent = { id: string; name: string; state: HealthState };

/** Heartbeat cadence is 10 s (worker). 3 missed beats = degraded, 12 = down. */
export const HEARTBEAT_DEGRADED_S = 30;
export const HEARTBEAT_DOWN_S = 120;
/** Age of the oldest due-but-unsent message (queue) or webhook delivery. */
export const QUEUE_DEGRADED_S = 120;
export const QUEUE_DOWN_S = 900;
export const BACKLOG_DEGRADED = 5000;
export const WEBHOOK_DEGRADED_S = 300;
export const WEBHOOK_DOWN_S = 1800;

const worst = (...s: HealthState[]): HealthState =>
  (['down', 'degraded', 'unknown', 'operational'] as const).find((x) => s.includes(x))!;
const byAge = (age: number, degraded: number, down: number): HealthState =>
  age >= down ? 'down' : age >= degraded ? 'degraded' : 'operational';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timed out')), ms).unref()),
  ]);
}

/**
 * Public, coarse service health read from the database the worker also uses. It returns states
 * only: no counts, ids, addresses, provider names or tenant data ever leave this function.
 */
export async function computeServiceHealth(db: Db, timeoutMs = 2500): Promise<ServiceComponent[]> {
  const q = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
    (await withTimeout(db.execute<T>(query), timeoutMs)).rows;
  const comp = (id: string, name: string, state: HealthState): ServiceComponent => ({
    id,
    name,
    state,
  });

  try {
    await q(sql`select 1`);
  } catch {
    return [
      comp('database', 'Database', 'down'),
      comp('worker', 'Delivery worker', 'unknown'),
      comp('queue', 'Send queue', 'unknown'),
      comp('delivery', 'Email delivery', 'unknown'),
      comp('webhooks', 'Customer webhooks', 'unknown'),
    ];
  }

  const safe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch {
      return undefined;
    }
  };

  const beat = await safe(async () => {
    const [r] = await q<{ age: number; value: { direct?: boolean; providers?: string[] } }>(
      sql`select extract(epoch from (now() - updated_at))::float as age, value
          from platform_settings where key = 'worker_heartbeat'`,
    );
    return r;
  });
  const workerState: HealthState = !beat
    ? 'down'
    : byAge(Number(beat.age), HEARTBEAT_DEGRADED_S, HEARTBEAT_DOWN_S);

  const queue = await safe(async () => {
    const [age] = await q<{ s: number | null }>(
      sql`select greatest(
            extract(epoch from (now() - (select min(next_attempt_at) from email_recipients
              where state in ('queued','deferred') and next_attempt_at <= now()))),
            extract(epoch from (now() - (select min(available_at) from outbox_events
              where dispatched_at is null and available_at <= now())))
          )::float as s`,
    );
    const [n] = await q<{ n: string }>(
      sql`select count(*)::text as n from email_recipients where state in ('queued','deferred','sending')`,
    );
    return { age: Math.max(0, Number(age?.s ?? 0)), backlog: Number(n?.n ?? 0) };
  });
  const queueState: HealthState = !queue
    ? 'unknown'
    : worst(
        byAge(queue.age, QUEUE_DEGRADED_S, QUEUE_DOWN_S),
        queue.backlog >= BACKLOG_DEGRADED ? 'degraded' : 'operational',
      );

  const attempts = await safe(async () => {
    const [r] = await q<{ total: string; failed: string }>(
      sql`select count(*)::text as total, count(*) filter (where outcome = 'transient')::text as failed
          from provider_attempts where started_at > now() - interval '15 minutes' and outcome is not null`,
    );
    return { total: Number(r?.total ?? 0), failed: Number(r?.failed ?? 0) };
  });
  const paths = beat?.value?.providers?.length ?? 0;
  let deliveryState: HealthState;
  if (!beat || workerState === 'down') deliveryState = 'down';
  else if (paths === 0) deliveryState = 'down';
  else if (attempts && attempts.total >= 10 && attempts.failed === attempts.total)
    deliveryState = 'down';
  else if (attempts && attempts.total >= 5 && attempts.failed / attempts.total >= 0.5)
    deliveryState = 'degraded';
  else deliveryState = workerState === 'degraded' ? 'degraded' : 'operational';

  const hooks = await safe(async () => {
    const [r] = await q<{ s: number | null }>(
      sql`select extract(epoch from (now() - min(next_attempt_at)))::float as s
          from webhook_deliveries where state = 'pending' and next_attempt_at <= now()`,
    );
    return Math.max(0, Number(r?.s ?? 0));
  });
  const hooksState: HealthState =
    hooks === undefined
      ? 'unknown'
      : // A stopped worker cannot deliver, so a waiting delivery is only an outage then.
        worst(
          byAge(hooks, WEBHOOK_DEGRADED_S, WEBHOOK_DOWN_S),
          workerState === 'down' && hooks > 0 ? 'degraded' : 'operational',
        );

  return [
    comp('database', 'Database', 'operational'),
    comp('worker', 'Delivery worker', workerState),
    comp('queue', 'Send queue', queueState),
    comp('delivery', 'Email delivery', deliveryState),
    comp('webhooks', 'Customer webhooks', hooksState),
  ];
}
