import { and, eq, schema, sql, type Db } from '@ddotmail/db';
import { openSecret, signPayload } from './crypto.js';
import { UnsafeDestinationError } from './ssrf.js';
import type { Poster } from './http.js';

/** Delay before attempt n+1 (index = attempts made so far - 1). Eight attempts spread over about a day. */
export const WEBHOOK_BACKOFF_MS = [
  30_000, 120_000, 600_000, 3_600_000, 10_800_000, 21_600_000, 43_200_000,
];
export const WEBHOOK_MAX_ATTEMPTS = WEBHOOK_BACKOFF_MS.length + 1;
export const WEBHOOK_DISABLE_AFTER = 20;
const LEASE_MS = 60_000;

export type DeliverDeps = {
  db: Db;
  post: Poster;
  authSecret: string;
  now?: () => Date;
  batch?: number;
};

type Claimed = {
  id: string;
  endpointId: string;
  eventId: string;
  payload: unknown;
  attemptCount: number;
};

/** Claims due deliveries (SKIP LOCKED + a lease), sends them, records the outcome. Returns how many were attempted. */
export async function deliverDueWebhooks(d: DeliverDeps): Promise<number> {
  const now = d.now?.() ?? new Date();
  const claimed = await d.db.transaction(async (tx) => {
    const res = await tx.execute<{
      id: string;
      endpoint_id: string;
      event_id: string;
      payload: unknown;
      attempt_count: number;
    }>(sql`
      update webhook_deliveries w
         set attempt_count = w.attempt_count + 1,
             next_attempt_at = ${new Date(now.getTime() + LEASE_MS).toISOString()}::timestamptz
       where w.id in (
         select id from webhook_deliveries
          where state = 'pending' and next_attempt_at <= ${now.toISOString()}::timestamptz
          order by next_attempt_at
          limit ${d.batch ?? 25}
          for update skip locked)
      returning w.id, w.endpoint_id, w.event_id, w.payload, w.attempt_count`);
    return res.rows.map<Claimed>((r) => ({
      id: r.id,
      endpointId: r.endpoint_id,
      eventId: r.event_id,
      payload: r.payload,
      attemptCount: r.attempt_count,
    }));
  });
  await Promise.all(claimed.map((c) => attempt(d, c, now)));
  return claimed.length;
}

async function attempt(d: DeliverDeps, c: Claimed, now: Date): Promise<void> {
  const [ep] = await d.db
    .select()
    .from(schema.webhookEndpoints)
    .where(eq(schema.webhookEndpoints.id, c.endpointId));
  const fail = (error: string, status: number | null, permanent: boolean) =>
    recordFailure(d, c, ep?.id, error, status, permanent, now);
  if (!ep || ep.status !== 'active') return void (await fail('endpoint_disabled', null, true));

  const body = JSON.stringify(c.payload);
  const t = Math.floor(now.getTime() / 1000);
  let secret: string;
  try {
    secret = openSecret(ep.secretEnc, d.authSecret);
  } catch {
    return void (await fail('secret_unreadable', null, true));
  }
  try {
    const res = await d.post(ep.url, {
      headers: {
        'content-type': 'application/json',
        'user-agent': 'DdotMail-Webhooks/1',
        'ddotmail-id': c.eventId,
        'ddotmail-timestamp': String(t),
        'ddotmail-signature': signPayload(secret, t, body),
      },
      body,
    });
    if (res.status >= 200 && res.status < 300) {
      await d.db
        .update(schema.webhookDeliveries)
        .set({ state: 'delivered', lastStatus: res.status, lastError: null, deliveredAt: now })
        .where(eq(schema.webhookDeliveries.id, c.id));
      await d.db
        .update(schema.webhookEndpoints)
        .set({ consecutiveFailures: 0 })
        .where(eq(schema.webhookEndpoints.id, ep.id));
      return;
    }
    await fail(`http_${res.status}`, res.status, false);
  } catch (e) {
    if (e instanceof UnsafeDestinationError) await fail(e.message, null, true);
    else await fail(e instanceof Error ? e.message.slice(0, 200) : 'error', null, false);
  }
}

async function recordFailure(
  d: DeliverDeps,
  c: Claimed,
  endpointId: string | undefined,
  error: string,
  status: number | null,
  permanent: boolean,
  now: Date,
) {
  const exhausted = permanent || c.attemptCount >= WEBHOOK_MAX_ATTEMPTS;
  await d.db
    .update(schema.webhookDeliveries)
    .set({
      state: exhausted ? 'failed' : 'pending',
      lastStatus: status,
      lastError: error,
      nextAttemptAt: exhausted
        ? undefined
        : new Date(now.getTime() + WEBHOOK_BACKOFF_MS[c.attemptCount - 1]!),
    })
    .where(eq(schema.webhookDeliveries.id, c.id));
  if (!endpointId || error === 'endpoint_disabled') return;
  const [ep] = await d.db
    .update(schema.webhookEndpoints)
    .set({ consecutiveFailures: sql`${schema.webhookEndpoints.consecutiveFailures} + 1` })
    .where(eq(schema.webhookEndpoints.id, endpointId))
    .returning({ n: schema.webhookEndpoints.consecutiveFailures });
  if (ep && ep.n >= WEBHOOK_DISABLE_AFTER) {
    await d.db
      .update(schema.webhookEndpoints)
      .set({ status: 'disabled', disabledReason: 'consecutive_failures' })
      .where(
        and(
          eq(schema.webhookEndpoints.id, endpointId),
          eq(schema.webhookEndpoints.status, 'active'),
        ),
      );
  }
}
