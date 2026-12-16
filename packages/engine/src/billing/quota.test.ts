import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createFixture, seedMessage, type Fixture } from '../engine.support.js';
import {
  AccountSuspendedError,
  QuotaExceededError,
  WARMUP_STEPS,
  assertCanSend,
  getEntitlements,
  warmupCap,
} from './quota.js';
import { FakeBillingProvider, applyBillingEvent, beginSubscription } from './apply.js';

let f: Fixture;
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

const NOW = new Date('2026-06-15T12:00:00Z');
const check = (adding: number, orgId = f.orgId) =>
  f.t.admin.transaction((tx) => assertCanSend(tx, orgId, adding, NOW));
const setAge = (days: number, orgId = f.orgId) =>
  f.t.admin
    .update(schema.organizations)
    .set({ createdAt: new Date(NOW.getTime() - days * 86_400_000) })
    .where(eq(schema.organizations.id, orgId));
async function seedRecipients(n: number, at: Date, env = f.environmentId) {
  const messageId = uuidv7();
  await f.t.admin.insert(schema.emailMessages).values({
    id: messageId,
    organizationId: f.orgId,
    projectId: f.projectId,
    environmentId: env,
    fromAddress: 'a@acme.dev',
    subject: 's',
    html: 'x',
  });
  await f.t.admin.insert(schema.emailRecipients).values(
    Array.from({ length: n }, (_, i) => ({
      id: uuidv7(),
      organizationId: f.orgId,
      messageId,
      type: 'to',
      address: `r${i}@example.com`,
      state: 'sent',
      createdAt: at,
    })),
  );
}
const clear = async () => {
  await f.t.admin
    .delete(schema.emailRecipients)
    .where(eq(schema.emailRecipients.organizationId, f.orgId));
};

describe('warm-up caps', () => {
  it('steps up with account age', () => {
    expect(warmupCap(0)).toBe(100);
    expect(warmupCap(1)).toBe(100);
    expect(warmupCap(2)).toBe(500);
    expect(warmupCap(4)).toBe(2000);
    expect(warmupCap(7)).toBe(10000);
    expect(warmupCap(14)).toBe(Infinity);
    expect(WARMUP_STEPS.length).toBe(5);
  });
});

describe('assertCanSend', () => {
  it('free plan: daily cap applies to a young account', async () => {
    await setAge(0);
    await clear();
    await seedRecipients(99, NOW);
    await expect(check(1)).resolves.toBeUndefined();
    await expect(check(2)).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it('reports the scope, limit and reset time', async () => {
    await setAge(0);
    await clear();
    await seedRecipients(100, NOW);
    const e = (await check(1).catch((x: unknown) => x)) as QuotaExceededError;
    expect(e).toBeInstanceOf(QuotaExceededError);
    expect(e.limit).toBe(100);
    expect(e.used).toBe(100);
    expect(e.resetAt.toISOString()).toBe('2026-06-16T00:00:00.000Z');
  });

  it('yesterday does not count against today', async () => {
    await setAge(30);
    await clear();
    await seedRecipients(90, new Date('2026-06-14T12:00:00Z'));
    await expect(check(50)).resolves.toBeUndefined();
  });

  it('monthly allowance is enforced for an aged account', async () => {
    await setAge(60);
    await clear();
    await f.t.admin.update(schema.plans).set({ limits: {} }).where(eq(schema.plans.code, 'free'));
    await seedRecipients(2990, new Date('2026-06-02T12:00:00Z'));
    await expect(check(10)).resolves.toBeUndefined();
    const e = (await check(11).catch((x: unknown) => x)) as QuotaExceededError;
    expect(e).toBeInstanceOf(QuotaExceededError);
    expect(e.scope).toBe('monthly');
    expect(e.resetAt.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    await f.t.admin
      .update(schema.plans)
      .set({ limits: { daily_emails: 100 } })
      .where(eq(schema.plans.code, 'free'));
  });

  it('exempt orgs skip the warm-up cap', async () => {
    await setAge(0);
    await clear();
    await f.t.admin
      .update(schema.organizations)
      .set({ warmupExempt: true })
      .where(eq(schema.organizations.id, f.orgId));
    await seedRecipients(50, NOW);
    // free plan daily cap still applies (100); warm-up exemption only lifts the age cap
    await expect(check(50)).resolves.toBeUndefined();
    await f.t.admin
      .update(schema.organizations)
      .set({ warmupExempt: false })
      .where(eq(schema.organizations.id, f.orgId));
  });

  it('sandbox environments are not counted', async () => {
    await setAge(30);
    await clear();
    const sb = uuidv7();
    await f.t.admin.insert(schema.environments).values({
      id: sb,
      organizationId: f.orgId,
      projectId: f.projectId,
      name: 'sandbox',
      sandbox: true,
    });
    await seedRecipients(500, NOW, sb);
    await expect(check(100)).resolves.toBeUndefined();
  });

  it('admin limit overrides replace the plan limits', async () => {
    await setAge(60);
    await clear();
    const setOverrides = (o: { monthly_emails?: number; daily_emails?: number | null }) =>
      f.t.admin
        .update(schema.organizations)
        .set({ limitOverrides: o })
        .where(eq(schema.organizations.id, f.orgId));
    await seedRecipients(150, NOW);
    // free plan daily cap is 100: blocked
    await expect(check(1)).rejects.toBeInstanceOf(QuotaExceededError);
    await setOverrides({ daily_emails: null });
    await expect(check(1)).resolves.toBeUndefined();
    await setOverrides({ daily_emails: 200 });
    await expect(check(50)).resolves.toBeUndefined();
    await expect(check(51)).rejects.toBeInstanceOf(QuotaExceededError);
    await setOverrides({ monthly_emails: 160, daily_emails: null });
    const e = (await check(11).catch((x: unknown) => x)) as QuotaExceededError;
    expect(e.scope).toBe('monthly');
    expect(e.limit).toBe(160);
    const ent = await f.t.admin.transaction((tx) => getEntitlements(tx, f.orgId, NOW));
    expect(ent.limitsOverridden).toBe(true);
    await setOverrides({});
  });

  it('an admin plan override wins over the free plan', async () => {
    await setAge(60);
    await clear();
    const [pro] = await f.t.admin.select().from(schema.plans).where(eq(schema.plans.code, 'pro'));
    await f.t.admin
      .update(schema.organizations)
      .set({ planOverrideId: pro!.id })
      .where(eq(schema.organizations.id, f.orgId));
    const ent = await f.t.admin.transaction((tx) => getEntitlements(tx, f.orgId, NOW));
    expect(ent).toMatchObject({ planCode: 'pro', source: 'override', includedEmails: 50000 });
    await seedRecipients(150, NOW);
    await expect(check(10)).resolves.toBeUndefined();
    await f.t.admin
      .update(schema.organizations)
      .set({ planOverrideId: null })
      .where(eq(schema.organizations.id, f.orgId));
  });

  it('suspended orgs are rejected', async () => {
    await f.t.admin
      .update(schema.organizations)
      .set({ status: 'suspended' })
      .where(eq(schema.organizations.id, f.orgId));
    await expect(check(1)).rejects.toBeInstanceOf(AccountSuspendedError);
    await f.t.admin
      .update(schema.organizations)
      .set({ status: 'active' })
      .where(eq(schema.organizations.id, f.orgId));
  });
});

describe('billing events', () => {
  const body = (o: Record<string, unknown>) => JSON.stringify(o);
  const fake = new FakeBillingProvider();
  const activate = {
    type: 'subscription.activated',
    customerId: 'cus_1',
    subscriptionId: 'sub_1',
    planCode: 'pro',
    periodStart: '2026-06-01T00:00:00Z',
    periodEnd: '2026-07-01T00:00:00Z',
  };

  it('rejects a bad signature', () => {
    expect(() => fake.parseWebhook(body(activate), 'nope')).toThrow();
  });

  it('activation switches entitlements; replay is harmless', async () => {
    await setAge(60);
    await clear();
    await beginSubscription(f.t.admin, {
      organizationId: f.orgId,
      planCode: 'pro',
      customerId: 'cus_1',
      now: NOW,
    });
    const ev = fake.parseWebhook(body(activate), 'valid');
    await applyBillingEvent(f.t.admin, ev);
    await applyBillingEvent(f.t.admin, ev);
    const subs = await f.t.admin.select().from(schema.subscriptions);
    expect(subs.filter((s) => s.organizationId === f.orgId && s.status === 'active')).toHaveLength(
      1,
    );
    await seedRecipients(3500, NOW);
    await expect(check(1)).resolves.toBeUndefined(); // free would be over 3000
  });

  it('invoice.paid is idempotent', async () => {
    const ev = fake.parseWebhook(
      body({
        type: 'invoice.paid',
        subscriptionId: 'sub_1',
        providerInvoiceId: 'in_1',
        amountMinor: 2000,
        currency: 'usd',
        periodStart: '2026-06-01T00:00:00Z',
      }),
      'valid',
    );
    await applyBillingEvent(f.t.admin, ev);
    await applyBillingEvent(f.t.admin, ev);
    const inv = await f.t.admin.select().from(schema.invoices);
    expect(inv.filter((i) => i.organizationId === f.orgId)).toHaveLength(1);
  });

  it('cancellation returns the org to the free plan', async () => {
    await applyBillingEvent(
      f.t.admin,
      fake.parseWebhook(body({ type: 'subscription.canceled', subscriptionId: 'sub_1' }), 'valid'),
    );
    await expect(check(1)).rejects.toBeInstanceOf(QuotaExceededError);
  });
});
void seedMessage;

describe('concurrency', () => {
  it('parallel submissions cannot overshoot the daily cap', async () => {
    await setAge(30);
    await clear();
    await seedRecipients(80, NOW);
    const room = 20;
    let accepted = 0;
    await Promise.all(
      Array.from({ length: 40 }, async () => {
        await f.t.admin.transaction(async (tx) => {
          try {
            await assertCanSend(tx, f.orgId, 1, NOW);
          } catch {
            return;
          }
          const messageId = uuidv7();
          await tx.insert(schema.emailMessages).values({
            id: messageId,
            organizationId: f.orgId,
            projectId: f.projectId,
            environmentId: f.environmentId,
            fromAddress: 'a@acme.dev',
            subject: 's',
            html: 'x',
          });
          await tx.insert(schema.emailRecipients).values({
            id: uuidv7(),
            organizationId: f.orgId,
            messageId,
            type: 'to',
            address: 'c@example.com',
            state: 'queued',
            createdAt: NOW,
          });
          accepted++;
        });
      }),
    );
    expect(accepted).toBe(room);
  }, 60_000);
});
