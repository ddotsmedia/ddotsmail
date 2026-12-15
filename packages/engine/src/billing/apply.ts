import { and, eq, schema, sql, type Db } from '@ddotmail/db';
import type { BillingEvent, BillingProvider } from './provider.js';

/** In-memory provider for tests and local development. "Signature" is `valid` or anything else (rejected). */
export class FakeBillingProvider implements BillingProvider {
  readonly name = 'fake';
  customers = 0;
  canceled: string[] = [];
  async createCustomer() {
    return { customerId: `cus_fake_${++this.customers}` };
  }
  async startCheckout(i: { customerId: string; planCode: string }) {
    return { url: `https://billing.example.test/checkout/${i.customerId}/${i.planCode}` };
  }
  async cancelSubscription(id: string) {
    this.canceled.push(id);
  }
  parseWebhook(rawBody: string, signatureHeader: string): BillingEvent {
    if (signatureHeader !== 'valid') throw new Error('invalid signature');
    const j = JSON.parse(rawBody) as Record<string, string | number>;
    const d = (k: string) => new Date(String(j[k]));
    switch (j.type) {
      case 'subscription.activated':
        return {
          type: 'subscription.activated',
          customerId: String(j.customerId),
          subscriptionId: String(j.subscriptionId),
          planCode: String(j.planCode),
          periodStart: d('periodStart'),
          periodEnd: d('periodEnd'),
        };
      case 'subscription.renewed':
        return {
          type: 'subscription.renewed',
          subscriptionId: String(j.subscriptionId),
          periodStart: d('periodStart'),
          periodEnd: d('periodEnd'),
        };
      case 'subscription.canceled':
        return { type: 'subscription.canceled', subscriptionId: String(j.subscriptionId) };
      case 'payment.failed':
        return { type: 'payment.failed', subscriptionId: String(j.subscriptionId) };
      case 'invoice.paid':
        return {
          type: 'invoice.paid',
          subscriptionId: String(j.subscriptionId),
          providerInvoiceId: String(j.providerInvoiceId),
          amountMinor: Number(j.amountMinor),
          currency: String(j.currency),
          periodStart: d('periodStart'),
        };
      default:
        throw new Error('unknown event');
    }
  }
}

/** Records that checkout was started: an 'incomplete' subscription that the activation event completes. Admin role. */
export async function beginSubscription(
  db: Db,
  input: { organizationId: string; planCode: string; customerId: string; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const [plan] = await db
    .select()
    .from(schema.plans)
    .where(and(eq(schema.plans.code, input.planCode), eq(schema.plans.active, true)));
  if (!plan) throw new Error(`unknown plan ${input.planCode}`);
  const [row] = await db
    .insert(schema.subscriptions)
    .values({
      organizationId: input.organizationId,
      planId: plan.id,
      status: 'incomplete',
      providerCustomerId: input.customerId,
      currentPeriodStart: now,
      currentPeriodEnd: now,
    })
    .returning({ id: schema.subscriptions.id });
  return row!.id;
}

/** Applies one provider event. Idempotent: replaying an event changes nothing the second time. Admin role. */
export async function applyBillingEvent(db: Db, ev: BillingEvent): Promise<'applied' | 'ignored'> {
  const s = schema.subscriptions;
  switch (ev.type) {
    case 'subscription.activated': {
      const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.code, ev.planCode));
      if (!plan) return 'ignored';
      const rows = await db
        .update(s)
        .set({
          planId: plan.id,
          status: 'active',
          providerSubscriptionId: ev.subscriptionId,
          currentPeriodStart: ev.periodStart,
          currentPeriodEnd: ev.periodEnd,
          cancelAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(s.providerCustomerId, ev.customerId),
            sql`${s.status} in ('incomplete','canceled','active','trialing','past_due')`,
          ),
        )
        .returning({ id: s.id });
      return rows.length ? 'applied' : 'ignored';
    }
    case 'subscription.renewed': {
      const rows = await db
        .update(s)
        .set({
          status: 'active',
          currentPeriodStart: ev.periodStart,
          currentPeriodEnd: ev.periodEnd,
          updatedAt: new Date(),
        })
        .where(eq(s.providerSubscriptionId, ev.subscriptionId))
        .returning({ id: s.id });
      return rows.length ? 'applied' : 'ignored';
    }
    case 'subscription.canceled': {
      const rows = await db
        .update(s)
        .set({ status: 'canceled', updatedAt: new Date() })
        .where(eq(s.providerSubscriptionId, ev.subscriptionId))
        .returning({ id: s.id });
      return rows.length ? 'applied' : 'ignored';
    }
    case 'payment.failed': {
      const rows = await db
        .update(s)
        .set({ status: 'past_due', updatedAt: new Date() })
        .where(eq(s.providerSubscriptionId, ev.subscriptionId))
        .returning({ id: s.id });
      return rows.length ? 'applied' : 'ignored';
    }
    case 'invoice.paid': {
      const [sub] = await db
        .select()
        .from(s)
        .where(eq(s.providerSubscriptionId, ev.subscriptionId));
      if (!sub) return 'ignored';
      const ins = await db
        .insert(schema.invoices)
        .values({
          organizationId: sub.organizationId,
          subscriptionId: sub.id,
          number: `INV-${ev.providerInvoiceId}`,
          period: ev.periodStart.toISOString().slice(0, 7),
          amountMinor: ev.amountMinor,
          currency: ev.currency,
          status: 'paid',
          providerInvoiceId: ev.providerInvoiceId,
        })
        .onConflictDoNothing()
        .returning({ id: schema.invoices.id });
      return ins.length ? 'applied' : 'ignored';
    }
  }
}
