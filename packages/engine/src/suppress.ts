import { and, eq, inArray, schema, sql, type Tx } from '@ddotmail/db';

/** Returns lowercased suppressed address -> reason, for org-wide and project-scoped, current and stream-matching entries. */
export async function findSuppressed(
  tx: Tx,
  orgId: string,
  projectId: string,
  stream: string,
  addresses: string[],
): Promise<Map<string, string>> {
  const lower = [...new Set(addresses.map((a) => a.toLowerCase()))];
  if (lower.length === 0) return new Map();
  const s = schema.suppressions;
  const rows = await tx
    .select({ address: s.address, reason: s.reason })
    .from(s)
    .where(
      and(
        eq(s.organizationId, orgId),
        inArray(s.address, lower),
        sql`(${s.projectId} is null or ${s.projectId} = ${projectId})`,
        sql`${s.stream} in ('all', ${stream})`,
        sql`(${s.expiresAt} is null or ${s.expiresAt} > now())`,
      ),
    );
  return new Map(rows.map((r) => [r.address, r.reason]));
}
