import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, schema, sql, uuidv7 } from '@ddotmail/db';
import { createFixture, FakeProvider, seedMessage, type Fixture } from './engine.support.js';
import { CircuitBreaker } from './breaker.js';
import { applyEvent } from './events.js';
import { processMessage } from './sender.js';
import { rollupUsage, rollupRecent, USAGE_METRICS } from './usage.js';
import { withTenant } from '@ddotmail/db';

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

const usage = async () =>
  new Map(
    (await f.t.admin.select().from(schema.usageRecords)).map((r) => [
      `${r.period}|${r.metric}|${r.stream}`,
      r.quantity,
    ]),
  );
/** The ledger, counted independently of the rollup SQL. */
async function ledger() {
  const rows = await f.t.admin.select().from(schema.emailEvents);
  const msgs = new Map(
    (await f.t.admin.select().from(schema.emailMessages)).map((m) => [m.id, m.stream]),
  );
  const out = new Map<string, number>();
  for (const e of rows) {
    if (!(USAGE_METRICS as readonly string[]).includes(e.type)) continue;
    const k = `${e.occurredAt.toISOString().slice(0, 10)}|${e.type}|${msgs.get(e.messageId)}`;
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

describe('usage rollup', () => {
  it('equals the event ledger exactly, is idempotent, and picks up late events', async () => {
    const provider = new FakeProvider();
    const deps = { db: f.t.admin, provider, breaker: new CircuitBreaker({}), random: () => 0.5 };
    const m1 = await seedMessage(f.t.admin, f, { to: ['a@example.com', 'b@example.com'] });
    const m2 = await seedMessage(f.t.admin, f, { to: ['c@example.com'] });
    await processMessage(deps, m1.messageId);
    await processMessage(deps, m2.messageId);
    const ev = (rid: string, type: 'delivered' | 'bounced', key: string) =>
      withTenant(f.t.admin, { orgId: f.orgId }, (tx) =>
        applyEvent(tx, f.orgId, rid, {
          type,
          source: 'provider',
          provider: 'fake',
          dedupeKey: key,
          payload: { bounce_type: 'permanent' },
        }),
      );
    await ev(m1.recipientIds[0]!, 'delivered', 'u1');
    await ev(m1.recipientIds[1]!, 'bounced', 'u2');

    await rollupUsage(
      f.t.admin,
      new Date(Date.now() - 86_400_000),
      new Date(Date.now() + 86_400_000),
    );
    const a = await usage();
    expect(a).toEqual(await ledger());
    expect([...a.entries()].find(([k]) => k.includes('|sent|'))![1]).toBe(3);
    expect([...a.entries()].find(([k]) => k.includes('|bounced|'))![1]).toBe(1);

    // idempotent
    await rollupRecent(f.t.admin);
    expect(await usage()).toEqual(a);

    // a late event changes the total on the next run, and the totals still equal the ledger
    await ev(m2.recipientIds[0]!, 'delivered', 'u3');
    await rollupRecent(f.t.admin);
    expect(await usage()).toEqual(await ledger());
    expect(
      (await usage()).get(`${new Date().toISOString().slice(0, 10)}|delivered|transactional`),
    ).toBe(2);
  });

  it('does not meter sandbox environments, and tenants cannot write usage', async () => {
    const sandboxEnv = uuidv7();
    await f.t.admin.insert(schema.environments).values({
      id: sandboxEnv,
      organizationId: f.orgId,
      projectId: f.projectId,
      name: 'dev',
      sandbox: true,
    });
    const mid = uuidv7();
    const rid = uuidv7();
    await f.t.admin.insert(schema.emailMessages).values({
      id: mid,
      organizationId: f.orgId,
      projectId: f.projectId,
      environmentId: sandboxEnv,
      fromAddress: 'a@b.dev',
      subject: 's',
      text: 't',
      status: 'completed',
    });
    await f.t.admin.insert(schema.emailRecipients).values({
      id: rid,
      organizationId: f.orgId,
      messageId: mid,
      type: 'to',
      address: 'x@example.com',
      state: 'delivered',
    });
    await f.t.admin.insert(schema.emailEvents).values({
      organizationId: f.orgId,
      projectId: f.projectId,
      environmentId: sandboxEnv,
      messageId: mid,
      recipientId: rid,
      type: 'sent',
      dedupeKey: `sent:${rid}`,
    });
    const before = (await usage()).get(
      `${new Date().toISOString().slice(0, 10)}|sent|transactional`,
    );
    await rollupRecent(f.t.admin);
    expect((await usage()).get(`${new Date().toISOString().slice(0, 10)}|sent|transactional`)).toBe(
      before,
    );
    await expect(
      withTenant(f.t.app, { orgId: f.orgId }, (tx) =>
        tx
          .update(schema.usageRecords)
          .set({ quantity: 999999 })
          .where(and(eq(schema.usageRecords.organizationId, f.orgId))),
      ),
    ).rejects.toThrow();
    void sql;
  });
});
