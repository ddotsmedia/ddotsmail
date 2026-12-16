/** What an inbound message to the bounce domain says about one of our messages. */
export type InboundReport =
  | {
      kind: 'dsn';
      /** Per-recipient blocks of a message/delivery-status part (RFC 3464). */
      recipients: { finalRecipient?: string; action?: string; status?: string }[];
    }
  | {
      kind: 'arf';
      feedbackType: string;
      originalRcptTo?: string;
      /** Envelope sender of the original message, from the report's copy of its headers. */
      originalReturnPath?: string;
      originalMessageId?: string;
    }
  | { kind: 'unknown' };

const field = (block: string, name: string) =>
  new RegExp(`^${name}:[ \\t]*(.+(?:\\r?\\n[ \\t].+)*)`, 'im')
    .exec(block)?.[1]
    ?.replace(/\s+/g, ' ')
    .trim();
const addr = (v?: string) => {
  if (!v) return undefined;
  const a = (v.includes(';') ? v.slice(v.indexOf(';') + 1) : v).trim().replace(/^<|>$/g, '').trim();
  return a.includes('@') ? a.toLowerCase() : undefined;
};

/**
 * Small, tolerant parser for delivery status notifications and ARF feedback reports. Works on the
 * raw message text (no MIME decoding needed: both report parts are plain 7-bit text by standard).
 * Auto-replies and anything else come back as `unknown` and are ignored.
 */
export function parseInbound(raw: string): InboundReport {
  const text = raw.slice(0, 256 * 1024);
  if (/^Feedback-Type:/im.test(text) && /message\/feedback-report|^Feedback-Type:/im.test(text)) {
    return {
      kind: 'arf',
      feedbackType: (field(text, 'Feedback-Type') ?? 'abuse').toLowerCase(),
      originalRcptTo: addr(field(text, 'Original-Rcpt-To')),
      originalReturnPath:
        addr(field(text, 'Original-Mail-From')) ?? addr(field(text, 'Return-Path')),
      originalMessageId: field(text, 'Message-ID'),
    };
  }
  const ds = /content-type:\s*message\/delivery-status[^]*?\r?\n\r?\n([^]*?)(?:\r?\n--|$)/i.exec(
    text,
  );
  if (ds) {
    const blocks = ds[1]!
      .split(/\r?\n\s*\r?\n/)
      .filter((b) => /^(Final|Original)-Recipient:/im.test(b));
    return {
      kind: 'dsn',
      recipients: blocks.map((b) => ({
        finalRecipient: addr(field(b, 'Final-Recipient')) ?? addr(field(b, 'Original-Recipient')),
        action: field(b, 'Action')?.toLowerCase(),
        status: /([245]\.\d{1,3}\.\d{1,3})/.exec(field(b, 'Status') ?? '')?.[1],
      })),
    };
  }
  return { kind: 'unknown' };
}

/** Mailbox or domain does not exist (or is disabled): stop sending to it. Everything else is soft. */
export const isHardStatus = (status?: string) =>
  !!status && /^5\.(1\.(1|2|3|6|10)|2\.1)$/.test(status);
