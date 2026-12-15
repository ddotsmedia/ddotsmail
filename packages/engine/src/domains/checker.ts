import { resolveTxt } from 'node:dns/promises';
import { and, eq, schema, sql, withTenant, type Db } from '@ddotmail/db';
import { recordMatches, type RecordSpec } from './records.js';

/** TXT lookup. Returns [] for a definitive "no such record" (NXDOMAIN/NODATA); throws for anything inconclusive (timeout, SERVFAIL). */
export type DnsResolver = { txt(host: string): Promise<string[]> };

export const systemDnsResolver: DnsResolver = {
  async txt(host) {
    try {
      return (await resolveTxt(host)).map((chunks) => chunks.join(''));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'ENOTFOUND' || code === 'ENODATA') return [];
      throw e;
    }
  },
};

const MIN = 60_000;
export const RECHECK = {
  pending: 10 * MIN,
  pendingAfterDay: 60 * MIN,
  verified: 6 * 60 * MIN,
  failed: 24 * 60 * MIN,
  inconclusive: 10 * MIN,
  /** A domain that was never verified within this window is marked failed. */
  giveUpAfter: 72 * 60 * MIN,
};

export type CheckOutcome =
  | { status: 'verified' | 'pending' | 'failed'; changed: boolean; inconclusive?: false }
  | { status: 'unchanged'; changed: false; inconclusive: true };

/**
 * Looks up every record of one domain and updates record and domain status.
 * DNS answers are never trusted from the client: this runs server-side with our own resolver.
 * Lookups happen outside any transaction; a failed lookup (not "missing") leaves the status alone.
 */
export async function checkDomain(
  db: Db,
  orgId: string,
  domainId: string,
  resolver: DnsResolver,
  now: Date = new Date(),
): Promise<CheckOutcome | null> {
  const loaded = await withTenant(db, { orgId }, async (tx) => {
    const [d] = await tx
      .select()
      .from(schema.domains)
      .where(and(eq(schema.domains.organizationId, orgId), eq(schema.domains.id, domainId)));
    if (!d || d.deletedAt || d.status === 'suspended') return null;
    const recs = await tx
      .select()
      .from(schema.domainDnsRecords)
      .where(eq(schema.domainDnsRecords.domainId, domainId));
    return { d, recs };
  });
  if (!loaded) return null;
  const { d, recs } = loaded;

  const results: { id: string; status: 'ok' | 'mismatch' | 'missing'; observed: string | null }[] =
    [];
  try {
    for (const r of recs) {
      const values = await resolver.txt(r.host);
      const match = values.find((v) =>
        recordMatches(
          { purpose: r.purpose as RecordSpec['purpose'], expectedValue: r.expectedValue },
          v,
        ),
      );
      results.push({
        id: r.id,
        status: match ? 'ok' : values.length ? 'mismatch' : 'missing',
        observed: (match ?? values[0] ?? null)?.slice(0, 1000) ?? null,
      });
    }
  } catch {
    await withTenant(db, { orgId }, (tx) =>
      tx
        .update(schema.domains)
        .set({
          lastCheckedAt: now,
          nextCheckAt: new Date(now.getTime() + RECHECK.inconclusive),
        })
        .where(eq(schema.domains.id, domainId)),
    );
    return { status: 'unchanged', changed: false, inconclusive: true };
  }

  const byId = new Map(results.map((r) => [r.id, r]));
  const requiredOk = recs.filter((r) => r.required).every((r) => byId.get(r.id)?.status === 'ok');
  const missing = recs
    .filter((r) => r.required && byId.get(r.id)?.status !== 'ok')
    .map((r) => r.purpose);

  return withTenant(db, { orgId }, async (tx) => {
    for (const r of results) {
      await tx
        .update(schema.domainDnsRecords)
        .set({ status: r.status, observedValue: r.observed, lastCheckedAt: now })
        .where(eq(schema.domainDnsRecords.id, r.id));
    }
    let status: 'verified' | 'pending' | 'failed';
    let reason: string | null = null;
    if (requiredOk) {
      status = 'verified';
    } else if (d.status === 'verified') {
      status = 'failed';
      reason = `records_not_found:${missing.join(',')}`;
    } else if (now.getTime() - d.createdAt.getTime() > RECHECK.giveUpAfter) {
      status = 'failed';
      reason = `not_verified_in_72h:${missing.join(',')}`;
    } else {
      status = 'pending';
    }

    let next =
      status === 'verified'
        ? RECHECK.verified
        : status === 'failed'
          ? RECHECK.failed
          : RECHECK.pending;
    if (status === 'pending' && now.getTime() - d.createdAt.getTime() > 24 * 60 * MIN)
      next = RECHECK.pendingAfterDay;

    if (status === 'verified') {
      // A name can be verified in only one organization; the partial unique index decides races.
      await tx.execute(sql`savepoint claim`);
      try {
        await tx
          .update(schema.domains)
          .set({
            status,
            failureReason: null,
            verifiedAt: d.verifiedAt ?? now,
            lastCheckedAt: now,
            nextCheckAt: new Date(now.getTime() + next),
          })
          .where(eq(schema.domains.id, domainId));
        await tx.execute(sql`release savepoint claim`);
      } catch (e) {
        const code = (e as { cause?: { code?: string } }).cause?.code;
        if (code !== '23505') throw e;
        await tx.execute(sql`rollback to savepoint claim`);
        await tx
          .update(schema.domains)
          .set({
            status: 'failed',
            failureReason: 'claimed_by_another_organization',
            lastCheckedAt: now,
            nextCheckAt: new Date(now.getTime() + RECHECK.failed),
          })
          .where(eq(schema.domains.id, domainId));
        return { status: 'failed' as const, changed: d.status !== 'failed' };
      }
    } else {
      await tx
        .update(schema.domains)
        .set({
          status,
          failureReason: reason,
          lastCheckedAt: now,
          nextCheckAt: new Date(now.getTime() + next),
        })
        .where(eq(schema.domains.id, domainId));
    }
    return { status, changed: status !== d.status };
  });
}

/** Worker entry: claims due domains with a short lease so concurrent workers do not double-check, then checks each. */
export async function recheckDueDomains(
  db: Db,
  resolver: DnsResolver,
  now: Date = new Date(),
  batch = 20,
): Promise<number> {
  const due = await db.transaction(async (tx) => {
    const res = await tx.execute<{ id: string; organization_id: string }>(sql`
      update domains set next_check_at = ${new Date(now.getTime() + 5 * MIN).toISOString()}::timestamptz
       where id in (
         select id from domains
          where deleted_at is null and status <> 'suspended'
            and next_check_at <= ${now.toISOString()}::timestamptz
          order by next_check_at limit ${batch} for update skip locked)
      returning id, organization_id`);
    return res.rows;
  });
  for (const r of due) await checkDomain(db, r.organization_id, r.id, resolver, now);
  return due.length;
}
