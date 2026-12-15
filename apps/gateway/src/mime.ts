import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { submitEmailSchema, type SubmitEmailInput } from '@ddotmail/shared';

export class MimeRejected extends Error {
  constructor(
    message: string,
    readonly smtpCode: number,
    readonly enhanced: string,
  ) {
    super(message);
  }
}

const PASS_HEADERS = new Set([
  'in-reply-to',
  'references',
  'list-unsubscribe',
  'list-unsubscribe-post',
]);
const addrs = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((o) =>
    o.value.map((v) => v.address!).filter(Boolean),
  );

/**
 * Turns an SMTP message into the same validated input the HTTP API takes. Parsing (not string
 * concatenation) builds every field, then the shared schema enforces header-injection and limits.
 * Bcc recipients are whoever the envelope names beyond the To/Cc headers; no Bcc header survives.
 */
export async function mimeToInput(
  raw: Buffer,
  envelopeRcpt: string[],
): Promise<{ input: SubmitEmailInput; messageId?: string }> {
  let mail: ParsedMail;
  try {
    mail = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
  } catch {
    throw new MimeRejected('Message could not be parsed', 554, '5.6.0');
  }
  if (mail.attachments.length > 0)
    throw new MimeRejected('Attachments are not supported yet', 554, '5.6.0');
  const from = mail.from?.value[0];
  if (!from?.address) throw new MimeRejected('Missing or invalid From header', 554, '5.6.0');

  const to = addrs(mail.to);
  const cc = addrs(mail.cc);
  const known = new Set([...to, ...cc].map((a) => a.toLowerCase()));
  const bcc = envelopeRcpt.filter((a) => !known.has(a.toLowerCase()));
  const headers: Record<string, string> = {};
  for (const [k, v] of mail.headers) {
    const lower = k.toLowerCase();
    if (!(lower.startsWith('x-') || PASS_HEADERS.has(lower))) continue;
    const text = typeof v === 'string' ? v : Array.isArray(v) ? v.join(', ') : undefined;
    if (text !== undefined) headers[k] = text.slice(0, 998);
  }
  const parsed = submitEmailSchema.safeParse({
    from: from.name ? `${from.name.replace(/["<>\r\n]/g, '')} <${from.address}>` : from.address,
    to: to.length ? to : envelopeRcpt.slice(0, 1),
    cc,
    bcc: to.length ? bcc : envelopeRcpt.slice(1),
    reply_to: addrs(mail.replyTo).length ? addrs(mail.replyTo) : undefined,
    subject: (mail.subject ?? '').trim() || '(no subject)',
    html: typeof mail.html === 'string' ? mail.html : undefined,
    text: mail.text,
    headers,
  });
  if (!parsed.success)
    throw new MimeRejected(
      `Message rejected: ${parsed.error.issues[0]?.message ?? 'invalid'}`.slice(0, 200),
      554,
      '5.6.0',
    );
  return { input: parsed.data, messageId: mail.messageId };
}
