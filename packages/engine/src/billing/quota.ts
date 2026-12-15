import { and, eq, gte, schema, sql, type Tx } from '@ddotmail/db';

/** New accounts earn their sending volume: a daily cap by account age, unless a platform admin exempts them. */
export const WARMUP_STEPS: readonly { fromDay: number; dailyCap: number }[] = [
  { fromDay: 0, dailyCap: 100 },
  { fromDay: 2, dailyCap: 500 },
  { fromDay: 4, dailyCap: 2_000 },
  { fromDay: 7, dailyCap: 10_000 },
  { fromDay: 14, dailyCap: Number.POSITIVE_INFINITY },
];

/** Daily cap for an account of this age in whole days (Infinity once warmed up). */
export function warmupCap(ageDays: number): number {
  let cap = WARMUP_STEPS[0]!.dailyCap;
  for (const s of WARMUP_STEPS) if (ageDays >= s.fromDay) cap = s.dailyCap;
  return cap;
}

export type QuotaScope = 'monthly' | 'daily' | 'warmup';

/** Raised before anything is written; maps to 429 (API) and 452 (SMTP). */
export class QuotaExceededError extends Error {
  constructor(
    readonly scope: QuotaScope,
    readonly limit: number,
    readonly used: number,
    readonly resetAt: Date,
  ) {
    super(
      scope === 'monthly'
        ? `Monthly sending limit of ${limit} emails reached`
        : scope === 'warmup'
          ? `New-account daily limit of ${limit} emails reached`
          : `Daily sending limit of ${limit} emails reached`,
    );
  }
}

/** The organization is suspended (abuse controls or a platform admin). */
export class AccountSuspendedError extends Error {
  constructor() {
    super('This account is suspended. Contact support.');
  }
}

export type Entitlements = {
  planCode: string;
  includedEmails: number;
  dailyEmails: number | null;
  periodStart: Date;
  periodEnd: Date;
  source: 'subscription' | 'free';
};

const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Active subscription's plan and period, or the free plan on a calendar month. */
export async function getEntitlements(tx: Tx, orgId: string, now: Date): Promise<Entitlements> {
  const [sub] = await tx
    .select({
      code: schema.plans.code,
      included: schema.plans.includedEmails,
      limits: schema.plans.limits,
      start: schema.subscriptions.currentPeriodStart,
      end: schema.subscriptions.currentPeriodEnd,
    })
    .from(schema.subscriptions)
    .innerJoin(schema.plans, eq(schema.plans.id, schema.subscriptions.planId))
    .where(
      and(
        eq(schema.subscriptions.organizationId, orgId),
        sql`${schema.subscriptions.status} in ('active','trialing','past_due')`,
      ),
    );
  if (sub && sub.end > now)
    return {
      planCode: sub.code,
      includedEmails: sub.included,
      dailyEmails: sub.limits.daily_emails ?? null,
      periodStart: sub.start,
      periodEnd: sub.end,
      source: 'subscription',
    };
  const [free] = await tx.select().from(schema.plans).where(eq(schema.plans.code, 'free'));
  return {
    planCode: 'free',
    includedEmails: free?.includedEmails ?? 3000,
    dailyEmails: free?.limits.daily_emails ?? 100,
    periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    periodEnd: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
    source: 'free',
  };
}

/** Recipients accepted since `since` in real (non-sandbox) environments. Sandbox sends are free. */
export async function countRecipientsSince(tx: Tx, orgId: string, since: Date): Promise<number> {
  const r = schema.emailRecipients;
  const m = schema.emailMessages;
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(r)
    .innerJoin(m, and(eq(m.organizationId, r.organizationId), eq(m.id, r.messageId)))
    .innerJoin(
      schema.environments,
      and(
        eq(schema.environments.organizationId, m.organizationId),
        eq(schema.environments.id, m.environmentId),
      ),
    )
    .where(
      and(
        eq(r.organizationId, orgId),
        gte(r.createdAt, since),
        eq(schema.environments.sandbox, false),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Throws AccountSuspendedError or QuotaExceededError when adding `adding` recipients would exceed the
 * monthly plan allowance, the plan's daily cap or the new-account warm-up cap. Runs inside the
 * submit transaction; sandbox environments never call it.
 */
export async function assertCanSend(
  tx: Tx,
  orgId: string,
  adding: number,
  now: Date,
): Promise<void> {
  // Serialize concurrent submissions of one organization so count-then-insert cannot overshoot the cap.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${orgId}::text, 12))`);
  const [org] = await tx
    .select({
      status: schema.organizations.status,
      createdAt: schema.organizations.createdAt,
      exempt: schema.organizations.warmupExempt,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!org || org.status !== 'active') throw new AccountSuspendedError();

  const ent = await getEntitlements(tx, orgId, now);
  const used = await countRecipientsSince(tx, orgId, ent.periodStart);
  if (used + adding > ent.includedEmails)
    throw new QuotaExceededError('monthly', ent.includedEmails, used, ent.periodEnd);

  const day = startOfUtcDay(now);
  const tomorrow = new Date(day.getTime() + 86_400_000);
  const ageDays = Math.floor((now.getTime() - org.createdAt.getTime()) / 86_400_000);
  const warm = org.exempt ? Number.POSITIVE_INFINITY : warmupCap(ageDays);
  const daily = Math.min(ent.dailyEmails ?? Number.POSITIVE_INFINITY, warm);
  if (Number.isFinite(daily)) {
    const today = await countRecipientsSince(tx, orgId, day);
    if (today + adding > daily)
      throw new QuotaExceededError(
        (ent.dailyEmails ?? Infinity) <= warm ? 'daily' : 'warmup',
        daily,
        today,
        tomorrow,
      );
  }
}
