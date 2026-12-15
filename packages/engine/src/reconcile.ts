import { sql, type Db } from '@ddotmail/db';

export type PossibleDuplicate = {
  organizationId: string;
  messageId: string;
  recipientId: string;
  /** Provider whose attempt ended ambiguously (it may have accepted the message). */
  ambiguousProvider: string;
  /** Provider that later accepted the same recipient. */
  acceptedBy: string;
};

/**
 * Lists recipients that an ambiguous attempt (timeout, network error, 500/502/504, malformed
 * success) on one provider was followed by an accepted attempt on a different provider. Those are
 * the only cases where a failover could have delivered twice. Needs the admin role. Read-only.
 */
export async function findPossibleDuplicates(
  db: Db,
  opts: { since?: Date; limit?: number } = {},
): Promise<PossibleDuplicate[]> {
  const since = (opts.since ?? new Date(0)).toISOString();
  const res = await db.execute(sql`
    select distinct a.organization_id, a.message_id, a.recipient_id,
           a.provider as ambiguous_provider, b.provider as accepted_by
      from provider_attempts a
      join provider_attempts b
        on b.recipient_id = a.recipient_id and b.outcome = 'ok' and b.provider <> a.provider
     where a.outcome = 'transient'
       and a.started_at >= ${since}::timestamptz
       and (a.provider_error_code in ('timeout', 'network_error', 'malformed_response')
            or a.http_status in (500, 502, 504))
     order by a.message_id, a.recipient_id
     limit ${opts.limit ?? 1000}`);
  return res.rows.map((r) => ({
    organizationId: String(r.organization_id),
    messageId: String(r.message_id),
    recipientId: String(r.recipient_id),
    ambiguousProvider: String(r.ambiguous_provider),
    acceptedBy: String(r.accepted_by),
  }));
}
