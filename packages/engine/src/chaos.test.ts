import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, schema, sql } from '@ddotmail/db';
import { CircuitBreaker } from './breaker.js';
import { createRedis, createSendQueue, createSendWorker, enqueueSend } from './queue.js';
import { relayOutbox } from './relay.js';
import { CrashError, processMessage, type FaultPoint } from './sender.js';
import { dispatchDue, sweepStuck } from './sweep.js';
import { createFixture, FakeProvider, seedMessage, type Fixture } from './engine.support.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:4511';

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

/** Small seeded PRNG so a failing run can be replayed. */
function prng(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

async function runChaos(opts: {
  seed: number;
  n: number;
  crash: Record<FaultPoint, number>;
  flushRedisAt?: number;
  allowCrashLoopFailure?: boolean;
}) {
  const rand = prng(opts.seed);
  const provider = new FakeProvider();
  const keysByMessage = new Map<string, Set<string>>();
  const realSend = provider.send.bind(provider);
  provider.send = async (req) => {
    const id = req.idempotencyKey;
    const set = keysByMessage.get(id) ?? new Set();
    set.add(id);
    keysByMessage.set(id, set);
    return realSend(req);
  };

  const messages: string[] = [];
  for (let i = 0; i < opts.n; i++) {
    const m = await seedMessage(f.t.admin, f, {
      to: [`c${opts.seed}-${i}@example.com`],
      cc: i % 3 === 0 ? [`cc${opts.seed}-${i}@example.com`] : [],
    });
    messages.push(m.messageId);
  }

  const breaker = new CircuitBreaker({ failureThreshold: 1000 });
  const crashes = { count: 0 };
  const deps = {
    db: f.t.admin,
    provider,
    breaker,
    fault: (point: FaultPoint) => {
      if (rand() < opts.crash[point]) {
        crashes.count++;
        throw new CrashError(`simulated death at ${point}`);
      }
    },
  };

  const conn = createRedis(REDIS_URL);
  const queueConn = createRedis(REDIS_URL);
  await conn.flushall();
  const queue = createSendQueue(queueConn);
  const worker = createSendWorker(
    conn,
    async (job) => void (await processMessage(deps, job.data.messageId)),
    4,
  );
  worker.on('error', () => undefined);
  queue.on('error', () => undefined);

  const enqueue = (id: string) => enqueueSend(queue, id);
  const deadline = Date.now() + 40_000;
  let flushed = false;
  let ticks = 0;
  const done = async () => {
    const rows = await f.t.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailRecipients)
      .where(
        and(
          inArray(schema.emailRecipients.messageId, messages),
          inArray(
            schema.emailRecipients.state,
            opts.allowCrashLoopFailure ? ['sent', 'failed'] : ['sent'],
          ),
        ),
      );
    const total = await f.t.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailRecipients)
      .where(inArray(schema.emailRecipients.messageId, messages));
    return rows[0]!.n === total[0]!.n;
  };

  while (Date.now() < deadline) {
    ticks++;
    await relayOutbox(f.t.admin, async (e) => enqueue(e.aggregateId), { batch: 25 }).catch(
      () => undefined,
    );
    if (opts.flushRedisAt !== undefined && !flushed && ticks === opts.flushRedisAt) {
      await conn.flushall(); // Redis loses everything: queue contents and job state
      flushed = true;
    }
    await sweepStuck(f.t.admin, { olderThanMs: 150 });
    await dispatchDue(f.t.admin, (id) => enqueue(id).catch(() => undefined));
    if (await done()) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const finished = await done();
  await worker.close(true);
  await queue.close();
  conn.disconnect();
  queueConn.disconnect();
  return { provider, keysByMessage, messages, crashes: crashes.count, finished };
}

async function assertNoLossNoDuplicates(r: Awaited<ReturnType<typeof runChaos>>, n: number) {
  expect(r.finished, 'every recipient eventually reached sent').toBe(true);
  expect(r.provider.ledger.size, 'exactly one real delivery per message').toBe(n);
  for (const [, keys] of r.keysByMessage)
    expect(keys.size, 'idempotency key is stable across retries').toBe(1);
  const evs = await f.t.admin
    .select({ recipientId: schema.emailEvents.recipientId, type: schema.emailEvents.type })
    .from(schema.emailEvents)
    .where(
      and(inArray(schema.emailEvents.messageId, r.messages), eq(schema.emailEvents.type, 'sent')),
    );
  const perRecipient = new Map<string, number>();
  for (const e of evs) perRecipient.set(e.recipientId, (perRecipient.get(e.recipientId) ?? 0) + 1);
  expect(
    [...perRecipient.values()].every((c) => c === 1),
    'one sent event per recipient',
  ).toBe(true);
  const msgs = await f.t.admin
    .select({ status: schema.emailMessages.status })
    .from(schema.emailMessages)
    .where(inArray(schema.emailMessages.id, r.messages));
  expect(msgs.every((m) => m.status === 'completed')).toBe(true);
}

describe('chaos: no loss, no duplicates', () => {
  it('workers die after the provider accepted, before the provider, and right after claiming', async () => {
    const r = await runChaos({
      seed: 7,
      n: 40,
      crash: { after_claim: 0.1, before_provider: 0.1, after_provider: 0.3 },
    });
    expect(r.crashes).toBeGreaterThan(5); // the chaos really happened
    await assertNoLossNoDuplicates(r, 40);
  }, 60_000);

  it('Redis loses everything mid-run (queue and job state wiped)', async () => {
    const r = await runChaos({
      seed: 11,
      n: 40,
      crash: { after_claim: 0, before_provider: 0.05, after_provider: 0.15 },
      flushRedisAt: 3,
    });
    await assertNoLossNoDuplicates(r, 40);
  }, 60_000);

  it('under a brutal crash rate every message ends sent or crash-loop-failed, never lost or duplicated', async () => {
    const r = await runChaos({
      seed: 23,
      n: 30,
      crash: { after_claim: 0.3, before_provider: 0.3, after_provider: 0.5 },
      allowCrashLoopFailure: true,
    });
    expect(r.crashes).toBeGreaterThan(20);
    expect(r.finished).toBe(true);
    const rs = await f.t.admin
      .select()
      .from(schema.emailRecipients)
      .where(inArray(schema.emailRecipients.messageId, r.messages));
    const sent = rs.filter((x) => x.state === 'sent');
    const failed = rs.filter((x) => x.state === 'failed');
    expect(sent.length + failed.length).toBe(rs.length);
    expect(failed.every((x) => x.attemptCount >= 6)).toBe(true); // only given up after the attempt cap
    expect(r.provider.ledger.size).toBeGreaterThanOrEqual(
      new Set(sent.map((x) => x.messageId)).size,
    );
    for (const [, keys] of r.keysByMessage) expect(keys.size).toBe(1);
  }, 60_000);
});
