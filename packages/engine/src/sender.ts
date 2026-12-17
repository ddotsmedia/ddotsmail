import { and, eq, inArray, schema, sql, type Db, type Tx } from '@ddotmail/db';
import {
  decideRetry,
  transition,
  type EmailEventType,
  type RecipientState,
} from '@ddotmail/shared';
import type { ProviderAdapter, ProviderResult, RecipientResult } from '@ddotmail/providers';
import type { CircuitBreaker } from './breaker.js';
import { applyEvent, fanOutEvents, type FanOutEvent } from './events.js';
import { findSuppressed } from './suppress.js';

/** Thrown by fault hooks to simulate the process dying at that exact point (nothing after it runs). */
export class CrashError extends Error {}

export type FaultPoint = 'after_claim' | 'before_provider' | 'after_provider';

export type SenderDeps = {
  db: Db;
  provider: ProviderAdapter;
  breaker: CircuitBreaker;
  now?: () => Date;
  random?: () => number;
  fault?: (point: FaultPoint, messageId: string) => void | Promise<void>;
};

export type ProcessOutcome =
  'nothing_due' | 'sent' | 'deferred' | 'failed' | 'circuit_open' | 'message_missing';

type Claimed = {
  id: string;
  address: string;
  type: string;
  attemptCount: number;
  firstAttemptAt: Date;
};

/**
 * Sends the due recipients of one message as one provider call (so cc/bcc semantics are kept).
 * The provider idempotency key is the message id, stable across retries, so a crash between the
 * provider accepting and us recording it cannot produce a second delivery: the sweep re-attempts
 * and the provider returns the original id.
 */
export async function processMessage(d: SenderDeps, messageId: string): Promise<ProcessOutcome> {
  const now = () => d.now?.() ?? new Date();
  const [msg] = await d.db
    .select()
    .from(schema.emailMessages)
    .where(eq(schema.emailMessages.id, messageId));
  if (!msg) return 'message_missing';
  if (msg.status === 'canceled') return 'nothing_due';

  // 1. Claim all due recipients atomically. Row locks make concurrent workers claim disjoint sets.
  const t0 = now();
  const claimed: Claimed[] = await d.db.transaction(async (tx) => {
    const r = schema.emailRecipients;
    const rows = await tx
      .update(r)
      .set({
        state: 'sending',
        claimedAt: t0,
        attemptCount: sql`${r.attemptCount} + 1`,
        firstAttemptAt: sql`coalesce(${r.firstAttemptAt}, ${t0.toISOString()}::timestamptz)`,
      })
      .where(
        and(
          eq(r.messageId, messageId),
          inArray(r.state, ['queued', 'deferred']),
          sql`(${r.nextAttemptAt} is null or ${r.nextAttemptAt} <= ${t0.toISOString()}::timestamptz)`,
        ),
      )
      .returning({
        id: r.id,
        address: r.address,
        type: r.type,
        attemptCount: r.attemptCount,
        firstAttemptAt: r.firstAttemptAt,
      });
    // Re-check suppressions at send time: an address may have bounced since the message was queued.
    if (rows.length) {
      const hit = await findSuppressed(
        tx,
        msg.organizationId,
        msg.projectId,
        msg.stream,
        rows.map((x) => x.address),
      );
      const drop = rows.filter((x) => hit.has(x.address.toLowerCase()));
      if (drop.length) {
        await tx
          .update(r)
          .set({ state: 'suppressed', nextAttemptAt: null })
          .where(
            inArray(
              r.id,
              drop.map((x) => x.id),
            ),
          );
        const evs = await tx
          .insert(schema.emailEvents)
          .values(
            drop.map((x) => ({
              organizationId: msg.organizationId,
              projectId: msg.projectId,
              environmentId: msg.environmentId,
              messageId,
              recipientId: x.id,
              type: 'suppressed',
              source: 'internal',
              payload: { reason: hit.get(x.address.toLowerCase()) },
              dedupeKey: `suppressed:${x.id}`,
              occurredAt: t0,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: schema.emailEvents.id, recipientId: schema.emailEvents.recipientId });
        await fanOutEvents(
          tx,
          evs.map((e) => {
            const x = drop.find((y) => y.id === e.recipientId)!;
            return {
              eventId: e.id,
              type: 'suppressed',
              occurredAt: t0,
              meta: {
                organizationId: msg.organizationId,
                projectId: msg.projectId,
                environmentId: msg.environmentId,
                messageId,
                recipientId: x.id,
                address: x.address,
              },
              payload: { reason: hit.get(x.address.toLowerCase()) },
            };
          }),
        );
        const dropIds = new Set(drop.map((x) => x.id));
        rows.splice(0, rows.length, ...rows.filter((x) => !dropIds.has(x.id)));
        await rollup(tx, msg.organizationId, messageId);
      }
    }
    const attemptIds = new Map<string, string>();
    if (rows.length) {
      // attempt_no is a log sequence (circuit-open rows included); attempt_count only counts real attempts.
      const inserted = await tx
        .insert(schema.providerAttempts)
        .values(
          rows.map((x) => ({
            organizationId: msg.organizationId,
            messageId,
            recipientId: x.id,
            attemptNo: sql<number>`(select coalesce(max(pa.attempt_no), 0) + 1 from provider_attempts pa where pa.recipient_id = ${x.id})`,
            provider: d.provider.name,
            startedAt: t0,
          })),
        )
        .returning({
          id: schema.providerAttempts.id,
          recipientId: schema.providerAttempts.recipientId,
        });
      for (const i of inserted) attemptIds.set(i.recipientId, i.id);
      await tx
        .update(schema.emailMessages)
        .set({ status: 'processing' })
        .where(eq(schema.emailMessages.id, messageId));
    }
    return rows.map((x) => ({
      ...x,
      firstAttemptAt: x.firstAttemptAt ?? t0,
      attemptId: attemptIds.get(x.id)!,
    }));
  });
  if (claimed.length === 0) return 'nothing_due';
  await d.fault?.('after_claim', messageId);

  // 2. Circuit breaker: do not call a provider that is known to be down, and do not burn an attempt.
  if (!d.breaker.allow()) {
    await finish(d, msg, claimed, { outcome: 'circuit_open' }, now());
    return 'circuit_open';
  }

  // 3. Call the provider.
  await d.fault?.('before_provider', messageId);
  const group = (type: string) => claimed.filter((c) => c.type === type).map((c) => c.address);
  const result = await d.provider.send({
    from: msg.fromAddress,
    to: group('to'),
    cc: group('cc'),
    bcc: group('bcc'),
    replyTo: msg.replyTo ?? undefined,
    subject: msg.subject,
    html: msg.html ?? undefined,
    text: msg.text ?? undefined,
    headers: msg.headers as Record<string, string>,
    tags: msg.tags as { name: string; value: string }[],
    idempotencyKey: `msg-${messageId}`,
    organizationId: msg.organizationId,
    messageId,
    recipientIds: Object.fromEntries(claimed.map((c) => [c.address.toLowerCase(), c.id])),
  });
  await d.fault?.('after_provider', messageId);

  if (result.outcome === 'ok') d.breaker.recordSuccess();
  else if (result.outcome === 'transient') d.breaker.recordFailure();
  return finish(d, msg, claimed, result, now());
}

type Msg = typeof schema.emailMessages.$inferSelect;
type Verdict = ProviderResult | { outcome: 'circuit_open' };

async function finish(
  d: SenderDeps,
  msg: Msg,
  claimed: Claimed[],
  v: Verdict,
  at: Date,
): Promise<ProcessOutcome> {
  const random = d.random ?? Math.random;
  const vProvider = (v as { provider?: string }).provider;
  const seen = new Set<ProcessOutcome>();
  const fan: FanOutEvent[] = [];
  const delivered: string[] = [];
  const unknown: { id: string; address: string; code?: string }[] = [];
  await d.db.transaction(async (tx) => {
    for (const c of claimed) {
      let outcome: ProcessOutcome = 'sent';
      // Providers that report per recipient (direct delivery) override the overall verdict.
      const rv: Verdict | RecipientResult =
        v.outcome === 'circuit_open' ? v : (v.perRecipient?.[c.address.toLowerCase()] ?? v);
      let next: RecipientState;
      let event: EmailEventType | null = null;
      let nextAttemptAt: Date | null = null;
      let eventKey = '';
      let reason: string | undefined;
      let attemptCount = c.attemptCount;
      let extra: Record<string, unknown> = {};
      let hardBounce = false;

      if (rv.outcome === 'ok') {
        next = transition('sending', 'provider_ok')!;
        event = 'sent';
        eventKey = `sent:${c.id}`;
        outcome = 'sent';
        // Direct delivery: record what the destination MX told us. Neither value means inbox delivery.
        if ('smtpOutcome' in rv && rv.smtpOutcome) {
          extra = { acceptance: rv.smtpOutcome };
          if (rv.smtpOutcome === 'accepted_unknown')
            unknown.push({
              id: c.id,
              address: c.address,
              code: 'code' in rv ? rv.code : undefined,
            });
        }
        if ('delivered' in rv && rv.delivered) delivered.push(c.id);
      } else if (rv.outcome === 'permanent') {
        next = transition('sending', 'permanent_failure')!;
        event = 'failed';
        eventKey = `failed:${c.id}`;
        reason = rv.code;
        outcome = 'failed';
        // The receiving server said the mailbox or domain does not exist: a synchronous hard bounce.
        if ('hardBounce' in rv && rv.hardBounce) {
          hardBounce = true;
          extra = {
            bounce_type: 'permanent',
            ...('smtpStatus' in rv && rv.smtpStatus ? { smtp_status: rv.smtpStatus } : {}),
          };
        }
      } else if (rv.outcome === 'circuit_open') {
        // Not the provider's fault and not an attempt: give the attempt back and wait for the breaker.
        next = transition('sending', 'transient_failure')!;
        nextAttemptAt = new Date(at.getTime() + d.breaker.cooldownMs);
        attemptCount = c.attemptCount - 1;
        outcome = 'circuit_open';
      } else {
        const dec = decideRetry(
          c.attemptCount,
          at.getTime() - c.firstAttemptAt.getTime(),
          rv.retryAfterMs,
          random,
        );
        if (dec.retry) {
          next = transition('sending', 'transient_failure')!;
          nextAttemptAt = new Date(at.getTime() + dec.delayMs);
          event = 'deferred';
          eventKey = `deferred:${c.id}:${c.attemptCount}`;
          reason = rv.code;
          outcome = 'deferred';
        } else {
          next = transition('sending', 'give_up')!;
          event = 'failed';
          eventKey = `failed:${c.id}`;
          reason = `${rv.code}:${dec.reason}`;
          outcome = 'failed';
        }
      }

      const r = schema.emailRecipients;
      // Guard on state so a recipient already recovered by the sweep is not overwritten.
      const updated = await tx
        .update(r)
        .set({
          state: next,
          nextAttemptAt,
          attemptCount,
          providerMessageId: rv.outcome === 'ok' ? rv.providerMessageId : undefined,
        })
        .where(and(eq(r.id, c.id), eq(r.state, 'sending')))
        .returning({ id: r.id });
      await tx
        .update(schema.providerAttempts)
        .set({
          finishedAt: at,
          ...(vProvider ? { provider: vProvider } : {}),
          outcome: rv.outcome,
          httpStatus: 'httpStatus' in rv ? rv.httpStatus : undefined,
          providerErrorCode: 'code' in rv ? rv.code : undefined,
          providerMessageId: rv.outcome === 'ok' ? rv.providerMessageId : undefined,
        })
        .where(
          and(
            eq(schema.providerAttempts.recipientId, c.id),
            eq(schema.providerAttempts.attemptNo, c.attemptCount),
          ),
        );
      if (updated.length && event) {
        const ins = await tx
          .insert(schema.emailEvents)
          .values({
            organizationId: msg.organizationId,
            projectId: msg.projectId,
            environmentId: msg.environmentId,
            messageId: msg.id,
            recipientId: c.id,
            type: event,
            source: 'internal',
            provider: vProvider ?? d.provider.name,
            payload: { ...(reason ? { reason } : {}), ...extra },
            dedupeKey: eventKey,
            occurredAt: at,
          })
          .onConflictDoNothing()
          .returning({ id: schema.emailEvents.id });
        if (ins[0] && hardBounce) {
          await tx
            .insert(schema.suppressions)
            .values({
              organizationId: msg.organizationId,
              projectId: null,
              address: c.address.toLowerCase(),
              reason: 'hard_bounce',
              stream: 'all',
              sourceEventId: ins[0].id,
            })
            .onConflictDoNothing();
        }
        if (ins[0]) {
          fan.push({
            eventId: ins[0].id,
            type: event,
            occurredAt: at,
            meta: {
              organizationId: msg.organizationId,
              projectId: msg.projectId,
              environmentId: msg.environmentId,
              messageId: msg.id,
              recipientId: c.id,
              address: c.address,
            },
            payload: { ...(reason ? { reason } : {}), ...extra },
          });
        }
      }
      seen.add(outcome);
    }
    await fanOutEvents(tx, fan);
    // Durable diagnostic for ambiguous acceptance (kept internal: not a customer webhook event).
    // The recipient stays `sent` and is never retried by this send.
    for (const u of unknown)
      await tx
        .insert(schema.emailEvents)
        .values({
          organizationId: msg.organizationId,
          projectId: msg.projectId,
          environmentId: msg.environmentId,
          messageId: msg.id,
          recipientId: u.id,
          type: 'accepted_unknown',
          source: 'internal',
          provider: vProvider ?? d.provider.name,
          payload: {
            reason: u.code ?? 'connection_lost_after_data',
            note: 'Connection failed after the final dot, before the 250 reply. The destination may or may not have accepted the message; it was not retried.',
          },
          dedupeKey: `accepted_unknown:${u.id}`,
          occurredAt: at,
        })
        .onConflictDoNothing();
    // Legacy flag only: no adapter sets it any more.
    for (const id of delivered)
      await applyEvent(tx, msg.organizationId, id, {
        type: 'delivered',
        source: 'internal',
        provider: vProvider ?? d.provider.name,
        dedupeKey: `delivered:${id}`,
        occurredAt: at,
      });
    await rollup(tx, msg.organizationId, msg.id);
  });
  for (const o of ['deferred', 'circuit_open', 'sent', 'failed'] as const)
    if (seen.has(o)) return o;
  return 'sent';
}

/** Message status follows its recipients. */
export async function rollup(tx: Tx, orgId: string, messageId: string): Promise<void> {
  const rows = await tx
    .select({ state: schema.emailRecipients.state })
    .from(schema.emailRecipients)
    .where(
      and(
        eq(schema.emailRecipients.organizationId, orgId),
        eq(schema.emailRecipients.messageId, messageId),
      ),
    );
  const states = rows.map((r) => r.state as RecipientState);
  const open = states.some((s) => s === 'queued' || s === 'sending' || s === 'deferred');
  const status = open ? 'processing' : states.every((s) => s === 'failed') ? 'failed' : 'completed';
  await tx
    .update(schema.emailMessages)
    .set({ status })
    .where(
      and(
        eq(schema.emailMessages.id, messageId),
        sql`${schema.emailMessages.status} <> 'canceled'`,
      ),
    );
}
