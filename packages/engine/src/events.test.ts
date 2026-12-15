import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, withTenant } from '@ddotmail/db';
import { replayState } from '@ddotmail/shared';
import { CircuitBreaker } from './breaker.js';
import { processMessage, type SenderDeps } from './sender.js';
import { applyEvent, rebuildRecipientStates } from './events.js';
import { createFixture, FakeProvider, seedMessage, type Fixture } from './engine.support.js';

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

const deps = (provider = new FakeProvider()): SenderDeps & { provider: FakeProvider } => ({
  db: f.t.admin,
  provider,
  breaker: new CircuitBreaker({}),
  random: () => 0.5,
});
const states = async (messageId: string) =>
  new Map(
    (
      await f.t.admin
        .select()
        .from(schema.emailRecipients)
        .where(eq(schema.emailRecipients.messageId, messageId))
    ).map((r) => [r.id, r.state]),
  );
const apply = (
  recipientId: string,
  type: 'delivered' | 'bounced' | 'complained',
  key: string,
  payload = {},
) =>
  withTenant(f.t.admin, { orgId: f.orgId }, (tx) =>
    applyEvent(tx, f.orgId, recipientId, {
      type,
      source: 'provider',
      provider: 'fake',
      dedupeKey: key,
      payload,
    }),
  );

describe('event application and projector', () => {
  it('rebuilding states from events equals the live states', async () => {
    const m = await seedMessage(f.t.admin, f, { to: ['a@example.com', 'b@example.com'] });
    await processMessage(deps(), m.messageId);
    await apply(m.recipientIds[0]!, 'delivered', 'k-del-1');
    await apply(m.recipientIds[1]!, 'bounced', 'k-bnc-1', { bounce_type: 'permanent' });
    const live = await states(m.messageId);
    expect([...live.values()].sort()).toEqual(['bounced', 'delivered']);
    const rebuilt = await withTenant(f.t.admin, { orgId: f.orgId }, (tx) =>
      rebuildRecipientStates(tx, f.orgId, m.messageId, replayState),
    );
    expect(rebuilt).toEqual(live);
  });

  it('ignores duplicate events and out-of-order events', async () => {
    const m = await seedMessage(f.t.admin, f, { to: ['dup@example.com'] });
    await processMessage(deps(), m.messageId);
    const id = m.recipientIds[0]!;
    expect((await apply(id, 'delivered', 'k-dup')).applied).toBe(true);
    expect(await apply(id, 'delivered', 'k-dup')).toEqual({ applied: false, reason: 'duplicate' });
    await apply(id, 'delivered', 'k-dup-2'); // second delivered is a state no-op
    expect((await states(m.messageId)).get(id)).toBe('delivered');
    const evs = await f.t.admin
      .select()
      .from(schema.emailEvents)
      .where(eq(schema.emailEvents.recipientId, id));
    expect(evs.filter((e) => e.type === 'delivered')).toHaveLength(2);
  });

  it('auto-suppresses on hard bounce and complaint, but not on a transient bounce', async () => {
    const m = await seedMessage(f.t.admin, f, {
      to: ['hard@example.com', 'soft@example.com', 'spam@example.com'],
    });
    await processMessage(deps(), m.messageId);
    await apply(m.recipientIds[0]!, 'bounced', 'k-h', { bounce_type: 'permanent' });
    await apply(m.recipientIds[1]!, 'bounced', 'k-s', { bounce_type: 'transient' });
    await apply(m.recipientIds[2]!, 'complained', 'k-c');
    const sup = await f.t.admin
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, f.orgId));
    const by = Object.fromEntries(sup.map((s) => [s.address, s.reason]));
    expect(by['hard@example.com']).toBe('hard_bounce');
    expect(by['spam@example.com']).toBe('complaint');
    expect(by['soft@example.com']).toBeUndefined();
  });

  it('the worker skips a suppressed address at send time without calling the provider', async () => {
    await f.t.admin
      .insert(schema.suppressions)
      .values({ organizationId: f.orgId, address: 'blocked@example.com', reason: 'manual' })
      .onConflictDoNothing();
    const m = await seedMessage(f.t.admin, f, { to: ['Blocked@Example.com'] });
    const d = deps();
    await processMessage(d, m.messageId);
    expect(d.provider.calls).toBe(0);
    expect([...(await states(m.messageId)).values()]).toEqual(['suppressed']);
    const msg = (
      await f.t.admin
        .select()
        .from(schema.emailMessages)
        .where(eq(schema.emailMessages.id, m.messageId))
    )[0]!;
    expect(msg.status).toBe('completed');
  });

  it('fans out to subscribed active endpoints only', async () => {
    const mk = (events: string[], status = 'active') =>
      f.t.admin
        .insert(schema.webhookEndpoints)
        .values({
          organizationId: f.orgId,
          projectId: f.projectId,
          environmentId: f.environmentId,
          url: 'https://example.com/h',
          secretEnc: 'x',
          events,
          status,
        })
        .returning({ id: schema.webhookEndpoints.id });
    const [a] = await mk(['email.delivered']);
    const [b] = await mk(['email.bounced']);
    const [c] = await mk(['*'], 'disabled');
    const m = await seedMessage(f.t.admin, f, { to: ['fan@example.com'] });
    await processMessage(deps(), m.messageId);
    await apply(m.recipientIds[0]!, 'delivered', 'k-fan');
    const ds = await f.t.admin.select().from(schema.webhookDeliveries);
    const forEvent = ds.filter((d) => d.eventType === 'email.delivered');
    expect(forEvent.map((d) => d.endpointId)).toEqual([a!.id]);
    expect(ds.some((d) => d.endpointId === b!.id || d.endpointId === c!.id)).toBe(false);
    expect(forEvent[0]!.payload).toMatchObject({
      type: 'email.delivered',
      data: { to: 'fan@example.com' },
    });
  });
});
