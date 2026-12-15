import { and, eq, gte, schema, sql, type Db } from '@ddotmail/db';
import { ABUSE_WINDOW_DAYS, evaluateHealth, type Health } from './thresholds.js';

export type AbuseRun = { orgs: number; flagged: number; suspended: number };

/** Per-organization sent/bounced/complained counts over the window, real (non-sandbox) environments only. */
export async function healthByOrg(db: Db, now: Date): Promise<Map<string, Health>> {
  const since = new Date(now.getTime() - ABUSE_WINDOW_DAYS * 86_400_000);
  const e = schema.emailEvents;
  const rows = await db
    .select({
      orgId: e.organizationId,
      type: e.type,
      n: sql<number>`count(*)::int`,
    })
    .from(e)
    .innerJoin(
      schema.environments,
      and(
        eq(schema.environments.organizationId, e.organizationId),
        eq(schema.environments.id, e.environmentId),
      ),
    )
    .where(
      and(
        gte(e.occurredAt, since),
        eq(schema.environments.sandbox, false),
        sql`${e.type} in ('sent','bounced','complained')`,
      ),
    )
    .groupBy(e.organizationId, e.type);
  const m = new Map<string, Health>();
  for (const r of rows) {
    const h = m.get(r.orgId) ?? { sent: 0, bounced: 0, complained: 0 };
    if (r.type === 'sent') h.sent = r.n;
    if (r.type === 'bounced') h.bounced = r.n;
    if (r.type === 'complained') h.complained = r.n;
    m.set(r.orgId, h);
  }
  return m;
}

/**
 * Evaluates every organization once. A finding is recorded once per (org, kind, level) while it is
 * open. A `suspend` finding also suspends the organization and writes an audit entry. Admin role.
 */
export async function evaluateAbuse(db: Db, now = new Date()): Promise<AbuseRun> {
  const health = await healthByOrg(db, now);
  const run: AbuseRun = { orgs: health.size, flagged: 0, suspended: 0 };
  for (const [orgId, h] of health) {
    for (const f of evaluateHealth(h)) {
      const level = f.level === 'suspend' ? 'suspended' : 'warning';
      await db.transaction(async (tx) => {
        const [open] = await tx
          .select({ id: schema.abuseFlags.id })
          .from(schema.abuseFlags)
          .where(
            and(
              eq(schema.abuseFlags.organizationId, orgId),
              eq(schema.abuseFlags.kind, f.kind),
              eq(schema.abuseFlags.level, level),
              eq(schema.abuseFlags.state, 'open'),
            ),
          );
        if (!open) {
          await tx.insert(schema.abuseFlags).values({
            organizationId: orgId,
            kind: f.kind,
            level,
            value: f.value,
            windowDays: ABUSE_WINDOW_DAYS,
            sample: f.sample,
            details: { ...h },
          });
          run.flagged++;
        }
        if (f.level === 'suspend') {
          const upd = await tx
            .update(schema.organizations)
            .set({
              status: 'suspended',
              suspendedAt: now,
              suspensionReason: `${f.kind} ${(f.value * 100).toFixed(2)}% over ${ABUSE_WINDOW_DAYS} days (${f.sample} sent)`,
            })
            .where(
              and(eq(schema.organizations.id, orgId), eq(schema.organizations.status, 'active')),
            )
            .returning({ id: schema.organizations.id });
          if (upd.length) {
            run.suspended++;
            await tx.insert(schema.auditLogs).values({
              organizationId: orgId,
              actorType: 'system',
              action: 'organization.auto_suspended',
              targetType: 'organization',
              targetId: orgId,
              metadata: { kind: f.kind, value: f.value, sample: f.sample },
            });
          }
        }
      });
    }
  }
  return run;
}

/** Platform-admin actions. Admin role. */
export async function listOpenFlags(db: Db) {
  return db
    .select()
    .from(schema.abuseFlags)
    .where(eq(schema.abuseFlags.state, 'open'))
    .orderBy(schema.abuseFlags.createdAt);
}

export async function resolveFlag(db: Db, flagId: string, actorUserId: string | null) {
  await db
    .update(schema.abuseFlags)
    .set({ state: 'reviewed', resolvedAt: new Date(), resolvedBy: actorUserId })
    .where(eq(schema.abuseFlags.id, flagId));
}

/** Lifts a suspension and resolves open flags. The next evaluation re-suspends if rates are still bad. */
export async function reinstateOrg(db: Db, orgId: string, actorUserId: string | null) {
  await db.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ status: 'active', suspendedAt: null, suspensionReason: null })
      .where(eq(schema.organizations.id, orgId));
    await tx
      .update(schema.abuseFlags)
      .set({ state: 'reviewed', resolvedAt: new Date(), resolvedBy: actorUserId })
      .where(and(eq(schema.abuseFlags.organizationId, orgId), eq(schema.abuseFlags.state, 'open')));
    await tx.insert(schema.auditLogs).values({
      organizationId: orgId,
      actorUserId,
      actorType: actorUserId ? 'user' : 'system',
      action: 'organization.reinstated',
      targetType: 'organization',
      targetId: orgId,
    });
  });
}
