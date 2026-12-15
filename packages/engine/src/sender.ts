import { and, eq, inArray, schema, sql, type Db, type Tx } from '@ddotmail/db';
import {
  decideRetry,
  transition,
  type EmailEventType,
  type RecipientState,
} from '@ddotmail/shared';
import type { ProviderAdapter, ProviderResult } from '@ddotmail/providers';
import type { CircuitBreaker } from './breaker.js';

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
  let outcome: ProcessOutcome = 'sent';
  await d.db.transaction(async (tx) => {
    for (const c of claimed) {
      let next: RecipientState;
      let event: EmailEventType | null = null;
      let nextAttemptAt: Date | null = null;
      let eventKey = '';
      let reason: string | undefined;
      let attemptCount = c.attemptCount;

      if (v.outcome === 'ok') {
        next = transition('sending', 'provider_ok')!;
        event = 'sent';
        eventKey = `sent:${c.id}`;
        outcome = 'sent';
      } else if (v.outcome === 'permanent') {
        next = transition('sending', 'permanent_failure')!;
        event = 'failed';
        eventKey = `failed:${c.id}`;
        reason = v.code;
        outcome = 'failed';
      } else if (v.outcome === 'circuit_open') {
        // Not the provider's fault and not an attempt: give the attempt back and wait for the breaker.
        next = transition('sending', 'transient_failure')!;
        nextAttemptAt = new Date(at.getTime() + d.breaker.cooldownMs);
        attemptCount = c.attemptCount - 1;
        outcome = 'circuit_open';
      } else {
        const dec = decideRetry(
          c.attemptCount,
          at.getTime() - c.firstAttemptAt.getTime(),
          v.retryAfterMs,
          random,
        );
        if (dec.retry) {
          next = transition('sending', 'transient_failure')!;
          nextAttemptAt = new Date(at.getTime() + dec.delayMs);
          event = 'deferred';
          eventKey = `deferred:${c.id}:${c.attemptCount}`;
          reason = v.code;
          outcome = 'deferred';
        } else {
          next = transition('sending', 'give_up')!;
          event = 'failed';
          eventKey = `failed:${c.id}`;
          reason = `${v.code}:${dec.reason}`;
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
          providerMessageId: v.outcome === 'ok' ? v.providerMessageId : undefined,
        })
        .where(and(eq(r.id, c.id), eq(r.state, 'sending')))
        .returning({ id: r.id });
      await tx
        .update(schema.providerAttempts)
        .set({
          finishedAt: at,
          outcome: v.outcome,
          httpStatus: 'httpStatus' in v ? v.httpStatus : undefined,
          providerErrorCode: 'code' in v ? v.code : undefined,
          providerMessageId: v.outcome === 'ok' ? v.providerMessageId : undefined,
        })
        .where(
          and(
            eq(schema.providerAttempts.recipientId, c.id),
            eq(schema.providerAttempts.attemptNo, c.attemptCount),
          ),
        );
      if (updated.length && event) {
        await tx
          .insert(schema.emailEvents)
          .values({
            organizationId: msg.organizationId,
            projectId: msg.projectId,
            environmentId: msg.environmentId,
            messageId: msg.id,
            recipientId: c.id,
            type: event,
            source: 'internal',
            provider: d.provider.name,
            payload: reason ? { reason } : {},
            dedupeKey: eventKey,
            occurredAt: at,
          })
          .onConflictDoNothing();
      }
    }
    await rollup(tx, msg.organizationId, msg.id);
  });
  return outcome;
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
