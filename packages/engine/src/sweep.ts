import { and, eq, inArray, isNull, schema, sql, type Db } from '@ddotmail/db';
import { MAX_ATTEMPTS } from '@ddotmail/shared';
import { rollup } from './sender.js';

export type SweepOptions = { olderThanMs?: number; now?: () => Date };

/**
 * Recovers recipients left in `sending` by a worker that died. They return to `deferred` and are due
 * immediately; the crashed attempt still counts. Because the provider idempotency key is stable the
 * re-attempt cannot double-send.
 */
export async function sweepStuck(db: Db, o: SweepOptions = {}): Promise<number> {
  const now = o.now?.() ?? new Date();
  const cutoff = new Date(now.getTime() - (o.olderThanMs ?? 5 * 60_000));
  return db.transaction(async (tx) => {
    const r = schema.emailRecipients;
    const rows = await tx
      .update(r)
      .set({
        // A message that keeps killing workers must not loop forever: after MAX_ATTEMPTS it fails.
        state: sql`case when ${r.attemptCount} >= ${MAX_ATTEMPTS} then 'failed' else 'deferred' end`,
        nextAttemptAt: sql`case when ${r.attemptCount} >= ${MAX_ATTEMPTS} then null else ${now.toISOString()}::timestamptz end`,
      })
      .where(
        and(eq(r.state, 'sending'), sql`${r.claimedAt} < ${cutoff.toISOString()}::timestamptz`),
      )
      .returning({ id: r.id, orgId: r.organizationId, messageId: r.messageId, state: r.state });
    for (const x of rows.filter((y) => y.state === 'failed')) {
      const [msg] = await tx
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.id, x.messageId));
      if (!msg) continue;
      await tx
        .insert(schema.emailEvents)
        .values({
          organizationId: x.orgId,
          projectId: msg.projectId,
          environmentId: msg.environmentId,
          messageId: x.messageId,
          recipientId: x.id,
          type: 'failed',
          source: 'internal',
          payload: { reason: 'worker_crash_loop' },
          dedupeKey: `failed:${x.id}`,
          occurredAt: now,
        })
        .onConflictDoNothing();
    }
    if (rows.length) {
      await tx
        .update(schema.providerAttempts)
        .set({ outcome: 'timeout', finishedAt: now })
        .where(
          and(
            inArray(
              schema.providerAttempts.recipientId,
              rows.map((x) => x.id),
            ),
            isNull(schema.providerAttempts.outcome),
          ),
        );
      const seen = new Set<string>();
      for (const x of rows) {
        if (seen.has(x.messageId)) continue;
        seen.add(x.messageId);
        await rollup(tx, x.orgId, x.messageId);
      }
    }
    return rows.length;
  });
}

/** Safety net and retry scheduler: finds messages with due recipients, independent of Redis state. */
export async function dispatchDue(
  db: Db,
  enqueue: (messageId: string) => Promise<void>,
  o: { now?: () => Date; limit?: number } = {},
): Promise<number> {
  const now = o.now?.() ?? new Date();
  const r = schema.emailRecipients;
  const rows = await db
    .selectDistinct({ messageId: r.messageId })
    .from(r)
    .where(
      and(
        inArray(r.state, ['queued', 'deferred']),
        sql`${r.nextAttemptAt} <= ${now.toISOString()}::timestamptz`,
      ),
    )
    .limit(o.limit ?? 200);
  for (const x of rows) await enqueue(x.messageId);
  return rows.length;
}
