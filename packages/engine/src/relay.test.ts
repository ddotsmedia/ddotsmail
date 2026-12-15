import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, isNull, schema, sql } from '@ddotmail/db';
import { relayOutbox } from './relay.js';
import { createFixture, seedMessage, type Fixture } from './engine.support.js';

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

describe('outbox relay', () => {
  it('dispatches each row exactly once across many concurrent relays (SKIP LOCKED)', async () => {
    const N = 150;
    for (let i = 0; i < N; i++) await seedMessage(f.t.admin, f, { to: [`u${i}@example.com`] });
    const seen: string[] = [];
    const enqueue = async (e: { id: string }) => {
      await new Promise((r) => setTimeout(r, 2));
      seen.push(e.id);
    };
    const results = await Promise.all(
      Array.from({ length: 8 }, () => relayOutbox(f.t.admin, enqueue, { batch: 20 })),
    );
    // Drain what the first pass left behind.
    while ((await relayOutbox(f.t.admin, enqueue, { batch: 50 })) > 0);
    expect(results.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(seen).toHaveLength(N);
    expect(new Set(seen).size).toBe(N);
    const pending = await f.t.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.outboxEvents)
      .where(isNull(schema.outboxEvents.dispatchedAt));
    expect(pending[0]!.n).toBe(0);
  });

  it('skips rows that are not yet available', async () => {
    const m = await seedMessage(f.t.admin, f);
    await f.t.admin
      .update(schema.outboxEvents)
      .set({ availableAt: new Date(Date.now() + 3_600_000) })
      .where(eq(schema.outboxEvents.aggregateId, m.messageId));
    const seen: string[] = [];
    await relayOutbox(f.t.admin, async (e) => void seen.push(e.aggregateId));
    expect(seen).not.toContain(m.messageId);
  });

  it('keeps the row and backs off when enqueueing fails, then delivers it later', async () => {
    const m = await seedMessage(f.t.admin, f);
    const fail = async (e: { aggregateId: string }) => {
      if (e.aggregateId === m.messageId) throw new Error('redis down');
    };
    await relayOutbox(f.t.admin, fail, { retryDelayMs: 60_000 });
    const [row] = await f.t.admin
      .select()
      .from(schema.outboxEvents)
      .where(eq(schema.outboxEvents.aggregateId, m.messageId));
    expect(row!.dispatchedAt).toBeNull();
    expect(row!.lastError).toContain('redis down');
    expect(row!.attempts).toBe(1);
    const later: string[] = [];
    await relayOutbox(f.t.admin, async (e) => void later.push(e.aggregateId), {
      now: () => new Date(Date.now() + 120_000),
    });
    expect(later).toContain(m.messageId);
  });
});
