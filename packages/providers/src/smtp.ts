import nodemailer from 'nodemailer';
import type { ProviderAdapter, ProviderResult, ProviderSendRequest } from './types.js';

export type SmtpRelayOptions = {
  host: string;
  port: number;
  /** Implicit TLS (port 465). Otherwise STARTTLS is required unless `allowPlaintext` is set. */
  secure?: boolean;
  /** Only for a trusted loopback or private-network relay. Never send credentials over the internet this way. */
  allowPlaintext?: boolean;
  /** Skip certificate verification (self-signed internal relay). Off by default. */
  allowSelfSigned?: boolean;
  auth?: { user: string; pass: string };
  timeoutMs?: number;
};

const NETWORK_CODES = new Set([
  'ECONNECTION',
  'ECONNREFUSED',
  'ECONNRESET',
  'ESOCKET',
  'EDNS',
  'ENOTFOUND',
  'EPROTOCOL',
  'EAI_AGAIN',
]);

/** Relays through any SMTP server (a smarthost, Postfix, another ESP's SMTP endpoint). */
export class SmtpRelayAdapter implements ProviderAdapter {
  readonly name = 'smtp';
  private readonly transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(opts: SmtpRelayOptions) {
    const t = opts.timeoutMs ?? 15_000;
    this.transport = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.secure ?? false,
      requireTLS: !opts.secure && !opts.allowPlaintext,
      ignoreTLS: !opts.secure && !!opts.allowPlaintext,
      ...(opts.auth ? { auth: opts.auth } : {}),
      tls: { rejectUnauthorized: !opts.allowSelfSigned },
      connectionTimeout: t,
      greetingTimeout: t,
      socketTimeout: t,
      logger: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(req: ProviderSendRequest): Promise<ProviderResult> {
    const domain = /@([^>\s]+)>?\s*$/.exec(req.from)?.[1] ?? 'ddotmail.invalid';
    // Deterministic Message-ID so a retried attempt carries the same id (receivers can dedupe).
    const messageId = `<${req.idempotencyKey.replace(/[^A-Za-z0-9._-]/g, '-')}@${domain}>`;
    try {
      const info = await this.transport.sendMail({
        from: req.from,
        to: req.to,
        cc: req.cc,
        bcc: req.bcc,
        replyTo: req.replyTo,
        subject: req.subject,
        html: req.html,
        text: req.text,
        messageId,
        headers: {
          ...(req.headers ?? {}),
          'X-Ddotmail-Idempotency-Key': req.idempotencyKey,
        },
      });
      return info.accepted.length > 0
        ? { outcome: 'ok', providerMessageId: messageId }
        : { outcome: 'permanent', code: 'smtp_all_rejected' };
    } catch (e) {
      return this.classify(e as { code?: string; responseCode?: number; command?: string });
    }
  }

  /** Error text is never copied: SMTP responses can echo addresses and message data. */
  private classify(e: { code?: string; responseCode?: number }): ProviderResult {
    const rc = e.responseCode;
    if (e.code === 'EAUTH')
      return { outcome: 'permanent', code: 'smtp_auth_failed', httpStatus: rc };
    if (typeof rc === 'number') {
      if (rc >= 500) return { outcome: 'permanent', code: `smtp_${rc}` };
      if (rc >= 400)
        return {
          outcome: 'transient',
          code: `smtp_${rc}`,
          ...(rc === 421 || rc === 450 || rc === 451 || rc === 452 ? { retryAfterMs: 60_000 } : {}),
        };
    }
    if (e.code === 'ETIMEDOUT' || e.code === 'ESOCKETTIMEDOUT')
      return { outcome: 'transient', code: 'timeout' };
    if (e.code && NETWORK_CODES.has(e.code)) return { outcome: 'transient', code: 'network_error' };
    return { outcome: 'transient', code: 'smtp_error' };
  }

  close(): void {
    this.transport.close();
  }
}
