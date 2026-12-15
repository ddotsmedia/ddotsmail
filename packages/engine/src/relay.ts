import { and, asc, eq, isNull, lte, schema, sql, type Db } from '@ddotmail/db';

export type Enqueue = (event: {
  id: string;
  topic: string;
  aggregateId: string;
  payload: unknown;
}) => Promise<void>;

export type RelayOptions = { batch?: number; now?: () => Date; retryDelayMs?: number };

/**
 * Moves due outbox rows to the queue. Rows are locked with FOR UPDATE SKIP LOCKED so any number of
 * relays can run concurrently without double-dispatching. A row is marked dispatched in the same
 * transaction that enqueued it; if the commit fails after enqueueing, the row is dispatched again,
 * which is safe because the queue job id is the outbox id (at-least-once + idempotent enqueue).
 * Must run on a role that can read every tenant (the platform admin role).
 */
export async function relayOutbox(db: Db, enqueue: Enqueue, o: RelayOptions = {}): Promise<number> {
  const batch = o.batch ?? 100;
  const now = o.now?.() ?? new Date();
  return db.transaction(async (tx) => {
    const t = schema.outboxEvents;
    const rows = await tx
      .select()
      .from(t)
      .where(and(isNull(t.dispatchedAt), lte(t.availableAt, now)))
      .orderBy(asc(t.availableAt))
      .limit(batch)
      .for('update', { skipLocked: true });
    let done = 0;
    for (const r of rows) {
      try {
        await enqueue({ id: r.id, topic: r.topic, aggregateId: r.aggregateId, payload: r.payload });
        await tx
          .update(t)
          .set({ dispatchedAt: now, attempts: sql`${t.attempts} + 1` })
          .where(eq(t.id, r.id));
        done++;
      } catch (e) {
        await tx
          .update(t)
          .set({
            attempts: sql`${t.attempts} + 1`,
            lastError: String((e as Error).message).slice(0, 200),
            availableAt: new Date(now.getTime() + (o.retryDelayMs ?? 30_000)),
          })
          .where(eq(t.id, r.id));
      }
    }
    return done;
  });
}
