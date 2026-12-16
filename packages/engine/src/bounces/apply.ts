import { eq, schema, type Db } from '@ddotmail/db';
import { applyEvent, type ApplyEventResult } from '../events.js';
import { isHardStatus, parseInbound } from './parse.js';
import { parseVerp } from './verp.js';

export type BounceConfig = { secret: string; bounceDomain: string };

export type InboundOutcome =
  | { handled: true; type: 'bounced' | 'complained'; result: ApplyEventResult }
  | { handled: false; reason: 'not_ours' | 'not_a_report' | 'delayed' | 'recipient_missing' };

/** Recipient id behind a message to the bounce domain: the VERP envelope, else the report's own copy. */
function recipientFor(rcptTo: string, raw: string, c: BounceConfig): string | null {
  const direct = parseVerp(rcptTo, c.secret, c.bounceDomain);
  if (direct) return direct;
  const r = parseInbound(raw);
  if (r.kind === 'arf' && r.originalReturnPath)
    return parseVerp(r.originalReturnPath, c.secret, c.bounceDomain);
  return null;
}

/**
 * Turns one inbound DSN or ARF complaint into a recipient event (bounced or complained), through
 * the same applyEvent path as provider webhooks: dedupe, state change, suppression, webhooks.
 */
export async function handleInboundReport(
  db: Db,
  c: BounceConfig,
  msg: { rcptTo: string; raw: string; receivedAt?: Date },
): Promise<InboundOutcome> {
  const recipientId = recipientFor(msg.rcptTo, msg.raw, c);
  if (!recipientId) return { handled: false, reason: 'not_ours' };
  const report = parseInbound(msg.raw);
  const [row] = await db
    .select({ orgId: schema.emailRecipients.organizationId })
    .from(schema.emailRecipients)
    .where(eq(schema.emailRecipients.id, recipientId));
  if (!row) return { handled: false, reason: 'recipient_missing' };

  let type: 'bounced' | 'complained';
  let payload: Record<string, unknown>;
  if (report.kind === 'arf') {
    type = 'complained';
    payload = { feedback_type: report.feedbackType, source: 'arf' };
  } else if (report.kind === 'dsn') {
    // A VERP address names one recipient; take the first failed block (receivers rarely send more).
    const b = report.recipients.find((x) => x.action === 'failed') ?? report.recipients[0];
    if (
      !b ||
      b.action === 'delayed' ||
      b.action === 'delivered' ||
      b.action === 'relayed' ||
      b.action === 'expanded'
    )
      return { handled: false, reason: 'delayed' };
    type = 'bounced';
    payload = {
      bounce_type: isHardStatus(b.status) ? 'permanent' : 'transient',
      ...(b.status ? { smtp_status: b.status } : {}),
      source: 'dsn',
    };
  } else return { handled: false, reason: 'not_a_report' };

  const result = await db.transaction((tx) =>
    applyEvent(tx, row.orgId, recipientId, {
      type,
      source: 'provider',
      provider: 'direct',
      dedupeKey: `${type}:${recipientId}`,
      occurredAt: msg.receivedAt ?? new Date(),
      payload,
    }),
  );
  if (!result.applied && result.reason === 'recipient_missing')
    return { handled: false, reason: 'recipient_missing' };
  return { handled: true, type, result };
}
