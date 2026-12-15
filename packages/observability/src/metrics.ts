import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { sql, type Db } from '@ddotmail/db';

/**
 * Label rules (privacy and cardinality): labels are fixed vocabularies (state, outcome, provider,
 * route template). Never an address, id, key, subject or tenant name.
 */
export function createMetrics(opts: { defaults?: boolean } = {}) {
  const registry = new Registry();
  if (opts.defaults !== false)
    collectDefaultMetrics({ register: registry, prefix: 'ddotmail_process_' });

  const httpDuration = new Histogram({
    name: 'ddotmail_http_request_duration_seconds',
    help: 'API request duration by route template',
    labelNames: ['method', 'route', 'status_class'] as const,
    buckets: [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  const outboxLag = new Gauge({
    name: 'ddotmail_outbox_lag_seconds',
    help: 'Age of the oldest undelivered outbox event',
    registers: [registry],
  });
  const queueAge = new Gauge({
    name: 'ddotmail_queue_oldest_due_seconds',
    help: 'How overdue the oldest due recipient is',
    registers: [registry],
  });
  const pending = new Gauge({
    name: 'ddotmail_recipients_pending',
    help: 'Recipients waiting to be sent, by state',
    labelNames: ['state'] as const,
    registers: [registry],
  });
  const attempts = new Counter({
    name: 'ddotmail_provider_attempts_total',
    help: 'Provider calls by provider and outcome',
    labelNames: ['provider', 'outcome'] as const,
    registers: [registry],
  });
  const events = new Counter({
    name: 'ddotmail_email_events_total',
    help: 'Email events by type',
    labelNames: ['type'] as const,
    registers: [registry],
  });
  const webhooks = new Gauge({
    name: 'ddotmail_webhook_deliveries',
    help: 'Customer webhook deliveries by state',
    labelNames: ['state'] as const,
    registers: [registry],
  });
  const smtpSessions = new Counter({
    name: 'ddotmail_smtp_sessions_total',
    help: 'SMTP sessions by result',
    labelNames: ['result'] as const,
    registers: [registry],
  });
  const smtpAuthFailures = new Counter({
    name: 'ddotmail_smtp_auth_failures_total',
    help: 'Failed SMTP logins',
    registers: [registry],
  });

  return {
    registry,
    httpDuration,
    outboxLag,
    queueAge,
    pending,
    attempts,
    events,
    webhooks,
    smtpSessions,
    smtpAuthFailures,
  };
}
export type Metrics = ReturnType<typeof createMetrics>;

/** Sets a counter to an absolute value read from the database (counters in tables only grow). */
function setCounter(c: Counter<string>, labels: Record<string, string>, value: number) {
  c.remove(labels);
  c.inc(labels, value);
}

/**
 * Database-backed series, refreshed on every scrape (needs the admin role: they are cross-tenant
 * aggregates with no tenant data in them). A failed query leaves the previous values in place.
 */
export async function refreshDbMetrics(m: Metrics, db: Db): Promise<void> {
  const one = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) =>
    (await db.execute<T>(q)).rows;
  const [lag] = await one<{ s: number | null }>(
    sql`select extract(epoch from (now() - min(available_at)))::float as s from outbox_events where dispatched_at is null and available_at <= now()`,
  );
  m.outboxLag.set(Math.max(0, Number(lag?.s ?? 0)));
  const [age] = await one<{ s: number | null }>(
    sql`select extract(epoch from (now() - min(next_attempt_at)))::float as s from email_recipients where state in ('queued','deferred') and next_attempt_at <= now()`,
  );
  m.queueAge.set(Math.max(0, Number(age?.s ?? 0)));
  m.pending.reset();
  for (const r of await one<{ state: string; n: string }>(
    sql`select state, count(*)::text as n from email_recipients where state in ('queued','deferred','sending') group by state`,
  ))
    m.pending.set({ state: r.state }, Number(r.n));
  for (const r of await one<{ provider: string; outcome: string | null; n: string }>(
    sql`select provider, coalesce(outcome,'in_flight') as outcome, count(*)::text as n from provider_attempts group by 1,2`,
  ))
    setCounter(
      m.attempts,
      { provider: r.provider, outcome: r.outcome ?? 'in_flight' },
      Number(r.n),
    );
  for (const r of await one<{ type: string; n: string }>(
    sql`select type, count(*)::text as n from email_events group by type`,
  ))
    setCounter(m.events, { type: r.type }, Number(r.n));
  m.webhooks.reset();
  for (const r of await one<{ state: string; n: string }>(
    sql`select state, count(*)::text as n from webhook_deliveries group by state`,
  ))
    m.webhooks.set({ state: r.state }, Number(r.n));
}
