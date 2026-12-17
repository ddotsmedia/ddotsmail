import { readFileSync } from 'node:fs';
import { promises as dnsp } from 'node:dns';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import nodemailer from 'nodemailer';
import type {
  ProviderAdapter,
  ProviderResult,
  ProviderSendRequest,
  RecipientResult,
} from './types.js';
import { DomainLimiter } from './limiter.js';

export type DirectResolver = {
  resolveMx(domain: string): Promise<{ exchange: string; priority: number }[]>;
  resolve4(host: string): Promise<string[]>;
};

export const systemMxResolver: DirectResolver = {
  resolveMx: (d) => dnsp.resolveMx(d),
  resolve4: (h) => dnsp.resolve4(h),
};

export type DkimKey = { domainName: string; keySelector: string; privateKey: string };

export type DirectOptions = {
  /** EHLO name. Must match the sending IP's PTR record and resolve back to that IP. */
  ehloName: string;
  /** Envelope sender (Return-Path) for one recipient; bounces come back to it. */
  returnPath(req: ProviderSendRequest, address: string): string;
  /** DKIM key for the From domain; null sends unsigned (receivers will likely junk it). */
  dkimFor?(req: ProviderSendRequest, fromDomain: string): Promise<DkimKey | null>;
  resolver?: DirectResolver;
  /** Destination port; 25 except in tests. */
  port?: number;
  timeoutMs?: number;
  /** Refuse to deliver without STARTTLS. Off by default: opportunistic TLS like every public MTA. */
  requireTls?: boolean;
  /** Tests only: allow MX hosts on loopback or private ranges. */
  allowPrivateTargets?: boolean;
  /** MX hosts tried per attempt, in preference order. */
  maxHosts?: number;
  limiter?: DomainLimiter;
  /** Domains delivered in parallel within one message. */
  parallelDomains?: number;
};

const HOST_STAGE = new Set(['CONN', 'EHLO', 'HELO', 'LHLO', 'STARTTLS', 'AUTH']);
const HARD_STATUS = /^5\.(1\.(1|2|3|6|10)|2\.1)$/;
const HARD_TEXT =
  /user unknown|no such (user|mailbox|recipient)|does not exist|unknown (user|recipient)|mailbox (not found|unavailable)|address rejected/i;

type SmtpError = {
  code?: string;
  responseCode?: number;
  command?: string;
  response?: string;
};

type Target = { name: string; ips: string[] };
type Targets =
  | { kind: 'ok'; hosts: Target[] }
  | { kind: 'permanent'; code: string }
  | { kind: 'transient'; code: string };

/** RFC 1918, loopback, link-local, CGNAT, multicast and reserved IPv4 ranges never receive our mail. */
export function isPublicIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number) as [number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || b === 0)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}

/** Enhanced status code (`5.1.1`) from an SMTP response line, if any. */
export function enhancedStatus(response?: string): string | undefined {
  return /\b([245]\.\d{1,3}\.\d{1,3})\b/.exec(response ?? '')?.[1];
}

export function domainOf(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (at < 1) return null;
  const d = domainToASCII(
    address
      .slice(at + 1)
      .trim()
      .toLowerCase()
      .replace(/\.$/, ''),
  );
  return d || null;
}

/**
 * Delivers straight to each recipient domain's MX over SMTP, without any third-party provider:
 * MX lookup (implicit MX fallback, null MX), opportunistic STARTTLS, DKIM signing with the
 * domain's own key, a per-recipient envelope sender so bounces map back to one recipient, and
 * per-domain rate limits. Each recipient gets its own outcome (see `perRecipient`).
 */
export class DirectMxAdapter implements ProviderAdapter {
  readonly name = 'direct';
  private readonly resolver: DirectResolver;
  private readonly limiter: DomainLimiter;

  constructor(private readonly o: DirectOptions) {
    this.resolver = o.resolver ?? systemMxResolver;
    this.limiter = o.limiter ?? new DomainLimiter();
  }

  async send(req: ProviderSendRequest): Promise<ProviderResult> {
    const fromDomain = domainOf(/<([^<>]+)>\s*$/.exec(req.from)?.[1] ?? req.from);
    if (!fromDomain) return { outcome: 'permanent', code: 'invalid_from' };
    const messageId = `<${req.idempotencyKey.replace(/[^A-Za-z0-9._-]/g, '-')}@${fromDomain}>`;
    let dkim: DkimKey | null = null;
    try {
      dkim = (await this.o.dkimFor?.(req, fromDomain)) ?? null;
    } catch {
      return { outcome: 'transient', code: 'dkim_lookup_failed' };
    }

    const all = [
      ...new Set(
        [...req.to, ...(req.cc ?? []), ...(req.bcc ?? [])].map((a) => a.trim().toLowerCase()),
      ),
    ];
    const per: Record<string, RecipientResult> = {};
    const byDomain = new Map<string, string[]>();
    for (const a of all) {
      const d = domainOf(a);
      if (!d) per[a] = { outcome: 'permanent', code: 'invalid_recipient', hardBounce: true };
      else byDomain.set(d, [...(byDomain.get(d) ?? []), a]);
    }

    const domains = [...byDomain.entries()];
    const width = Math.max(1, this.o.parallelDomains ?? 4);
    for (let i = 0; i < domains.length; i += width) {
      await Promise.all(
        domains.slice(i, i + width).map(async ([d, addrs]) => {
          Object.assign(per, await this.deliverDomain(d, addrs, req, dkim, messageId));
        }),
      );
    }
    return summarize(per, messageId);
  }

  private async deliverDomain(
    domain: string,
    addrs: string[],
    req: ProviderSendRequest,
    dkim: DkimKey | null,
    messageId: string,
  ): Promise<Record<string, RecipientResult>> {
    const out: Record<string, RecipientResult> = {};
    const all = (r: RecipientResult) => {
      for (const a of addrs) out[a] ??= r;
      return out;
    };
    const slot = this.limiter.acquire(domain, addrs.length);
    if (!slot.ok)
      return all({
        outcome: 'transient',
        code: 'domain_rate_limited',
        retryAfterMs: slot.retryAfterMs,
      });
    try {
      const t = await this.targets(domain);
      if (t.kind === 'permanent')
        return all({ outcome: 'permanent', code: t.code, hardBounce: true });
      if (t.kind === 'transient') return all({ outcome: 'transient', code: t.code });

      let pending = addrs;
      let lastCode = 'mx_unreachable';
      for (const host of t.hosts.slice(0, this.o.maxHosts ?? 3)) {
        for (const ip of host.ips.slice(0, 2)) {
          const tlsModes = this.o.requireTls ? ['required'] : ['opportunistic', 'plain'];
          for (const mode of tlsModes) {
            const r = await this.tryHost(ip, host.name, mode, pending, req, dkim, messageId);
            Object.assign(out, r.done);
            pending = r.pending;
            if (!pending.length) return out;
            lastCode = r.code ?? lastCode;
            if (!r.tlsFailed) break; // only a failed STARTTLS handshake retries in plain text
          }
        }
      }
      return all({ outcome: 'transient', code: lastCode, retryAfterMs: 5 * 60_000 });
    } finally {
      slot.release();
    }
  }

  /** One connection to one MX address. Recipients it could not settle come back as `pending`. */
  private async tryHost(
    ip: string,
    servername: string,
    mode: string,
    addrs: string[],
    req: ProviderSendRequest,
    dkim: DkimKey | null,
    messageId: string,
  ): Promise<{
    done: Record<string, RecipientResult>;
    pending: string[];
    code?: string;
    tlsFailed?: boolean;
  }> {
    const t = this.o.timeoutMs ?? 30_000;
    // nodemailer reports every disconnect as command 'CONN', so the SMTP stage is tracked from its
    // transaction log: only a failure after the final dot was written can mean "accepted, unknown".
    const stage: { value: DataStage } = { value: 'pre_data' };
    const transport = nodemailer.createTransport({
      host: ip,
      port: this.o.port ?? 25,
      secure: false,
      name: this.o.ehloName,
      requireTLS: mode === 'required',
      ignoreTLS: mode === 'plain',
      // Opportunistic TLS: public MX certificates often do not match; MTA-STS is not implemented yet.
      tls: { servername, rejectUnauthorized: false },
      pool: true,
      maxConnections: 1,
      connectionTimeout: t,
      greetingTimeout: t,
      socketTimeout: t * 2,
      logger: stageLogger(stage),
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const done: Record<string, RecipientResult> = {};
    try {
      for (let i = 0; i < addrs.length; i++) {
        const a = addrs[i]!;
        stage.value = 'pre_data';
        try {
          await transport.sendMail({
            from: req.from,
            to: req.to,
            cc: req.cc,
            replyTo: req.replyTo,
            subject: req.subject,
            html: req.html,
            text: req.text,
            messageId,
            headers: req.headers ?? {},
            envelope: { from: this.o.returnPath(req, a), to: [a] },
            ...this.dkimOption(dkim),
          });
          done[a] = {
            outcome: 'ok',
            providerMessageId: messageId,
            smtpOutcome: 'destination_accepted',
          };
        } catch (err) {
          const e = err as SmtpError;
          const cmd = e.command ?? '';
          if (!e.responseCode && (stage as { value: DataStage }).value === 'final_dot_sent') {
            // The terminating dot went out and no reply came: the MX may already own the message.
            // Settle this recipient as accepted_unknown; only the untouched ones try another host.
            done[a] = {
              outcome: 'ok',
              providerMessageId: messageId,
              smtpOutcome: 'accepted_unknown',
              code: `${networkCode(e)}_after_data`,
            };
            return {
              done,
              pending: addrs.slice(i + 1),
              code: networkCode(e),
            };
          }
          if (!e.responseCode || HOST_STAGE.has(cmd)) {
            // The host failed, not the recipient: try the next host with everything still pending.
            const tlsFailed = e.code === 'ETLS' || cmd === 'STARTTLS';
            return {
              done,
              pending: addrs.slice(i),
              code: e.responseCode ? `smtp_${e.responseCode}` : networkCode(e),
              tlsFailed,
            };
          }
          done[a] = classifyRecipient(e);
        }
      }
      return { done, pending: [] };
    } finally {
      transport.close();
    }
  }

  private dkimOption(k: DkimKey | null) {
    return k
      ? { dkim: { domainName: k.domainName, keySelector: k.keySelector, privateKey: k.privateKey } }
      : {};
  }

  /** MX hosts in preference order with their public IPv4 addresses. */
  async targets(domain: string): Promise<Targets> {
    let mx: { exchange: string; priority: number }[];
    try {
      mx = await this.resolver.resolveMx(domain);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ENOTFOUND') return { kind: 'permanent', code: 'no_such_domain' };
      if (code !== 'ENODATA') return { kind: 'transient', code: 'dns_error' };
      mx = [];
    }
    if (mx.length === 1 && ['', '.'].includes(mx[0]!.exchange.trim()))
      return { kind: 'permanent', code: 'null_mx' };
    // RFC 5321 5.1: no MX means the domain itself is the mail host.
    const names = mx.length
      ? [...mx]
          .sort((a, b) => a.priority - b.priority || Math.random() - 0.5)
          .map((m) => m.exchange.replace(/\.$/, ''))
      : [domain];
    const hosts: Target[] = [];
    let dnsTrouble = false;
    for (const name of names.slice(0, 5)) {
      try {
        const ips = (await this.resolver.resolve4(name)).filter(
          (ip) => this.o.allowPrivateTargets || isPublicIPv4(ip),
        );
        if (ips.length) hosts.push({ name, ips });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== 'ENOTFOUND' && code !== 'ENODATA') dnsTrouble = true;
      }
    }
    if (hosts.length) return { kind: 'ok', hosts };
    if (dnsTrouble) return { kind: 'transient', code: 'dns_error' };
    return { kind: 'permanent', code: mx.length ? 'mx_no_address' : 'no_mail_server' };
  }
}

type DataStage = 'pre_data' | 'final_dot_sent';

type LogFn = (data: Record<string, unknown> | undefined, ...rest: unknown[]) => void;

/** Nodemailer logger that only records whether the message's terminating dot has been written. */
function stageLogger(stage: { value: DataStage }) {
  const noop: LogFn = () => {};
  const info: LogFn = (data) => {
    // Logged once the encoded message, including the final "." line, has left the data stream.
    if (data?.tnx === 'message' && typeof data.outByteCount === 'number')
      stage.value = 'final_dot_sent';
  };
  return { level: noop, trace: noop, debug: noop, info, warn: noop, error: noop, fatal: noop };
}

function networkCode(e: SmtpError): string {
  if (e.code === 'ETIMEDOUT' || e.code === 'ESOCKETTIMEDOUT') return 'mx_timeout';
  if (e.code === 'ETLS') return 'mx_tls_failed';
  return 'mx_unreachable';
}

/** Error text is never copied whole: SMTP responses can echo addresses. Only codes are kept. */
export function classifyRecipient(e: SmtpError): RecipientResult {
  const rc = e.responseCode ?? 0;
  const status = enhancedStatus(e.response);
  if (rc >= 500) {
    const hard = status ? HARD_STATUS.test(status) : rc === 550 && HARD_TEXT.test(e.response ?? '');
    return {
      outcome: 'permanent',
      smtpOutcome: 'permanent_rejected',
      code: `smtp_${rc}`,
      hardBounce: hard,
      ...(status ? { smtpStatus: status } : {}),
    };
  }
  return {
    outcome: 'transient',
    smtpOutcome: 'transient_rejected',
    code: `smtp_${rc || 'error'}`,
    ...(rc === 421 || rc === 450 || rc === 451 || rc === 452 ? { retryAfterMs: 10 * 60_000 } : {}),
  };
}

/** Overall result: ok when anything was accepted (never re-route an accepted message). */
export function summarize(per: Record<string, RecipientResult>, messageId: string): ProviderResult {
  const rs = Object.values(per);
  if (rs.some((r) => r.outcome === 'ok'))
    return { outcome: 'ok', providerMessageId: messageId, perRecipient: per };
  const tr = rs.find((r) => r.outcome === 'transient');
  if (tr && tr.outcome === 'transient')
    return {
      outcome: 'transient',
      code: tr.code,
      ...(tr.retryAfterMs ? { retryAfterMs: tr.retryAfterMs } : {}),
      perRecipient: per,
    };
  const first = rs[0];
  return {
    outcome: 'permanent',
    code: rs.length === 1 && first?.outcome === 'permanent' ? first.code : 'recipients_rejected',
    perRecipient: per,
  };
}

/** Platform DKIM key from `<dir>/<domain>.pem`, or undefined when the file is not there. */
export function loadDkimKey(
  dir: string | undefined,
  domain: string,
  selector: string,
): DkimKey | undefined {
  if (!dir) return undefined;
  try {
    const privateKey = readFileSync(`${dir.replace(/\/$/, '')}/${domain}.pem`, 'utf8');
    return privateKey.includes('PRIVATE KEY')
      ? { domainName: domain, keySelector: selector, privateKey }
      : undefined;
  } catch {
    return undefined;
  }
}
