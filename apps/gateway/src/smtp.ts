import { createHash } from 'node:crypto';
import { SMTPServer, type SMTPServerOptions } from 'smtp-server';
import { schema, withTenant, eq, type Db } from '@ddotmail/db';
import {
  authenticateSmtp,
  AccountSuspendedError,
  DomainNotVerifiedError,
  QuotaExceededError,
  fromDomain,
  IdempotencyConflictError,
  InvalidEnvironmentError,
  isVerifiedSender,
  submitEmail,
  type SmtpPrincipal,
} from '@ddotmail/engine';
import { AuthThrottle } from './throttle.js';
import { MimeRejected, mimeToInput } from './mime.js';

export type SmtpLimits = {
  maxMessageBytes: number;
  maxRecipients: number;
  maxMessagesPerConnection: number;
  maxConnectionsPerIp: number;
  maxClients: number;
  socketTimeoutMs: number;
};
export const DEFAULT_LIMITS: SmtpLimits = {
  maxMessageBytes: 25 * 1024 * 1024,
  maxRecipients: 50,
  maxMessagesPerConnection: 100,
  maxConnectionsPerIp: 20,
  maxClients: 500,
  socketTimeoutMs: 60_000,
};

export type SmtpDeps = {
  db: Db;
  pepper: string;
  tls: { key: Buffer | string; cert: Buffer | string };
  /** true = implicit TLS (port 465); false = STARTTLS required (port 587). */
  implicitTls: boolean;
  hostname?: string;
  limits?: Partial<SmtpLimits>;
  throttle?: AuthThrottle;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

type Session = { user?: SmtpPrincipal; messages?: number; rcptCount?: number };
const reject = (code: number, enhanced: string, msg: string) =>
  Object.assign(new Error(`${enhanced} ${msg}`), { responseCode: code });

/**
 * Authenticated submission only. There is no code path that accepts mail without a verified
 * principal (authOptional is false and every command that moves mail checks session.user), so the
 * gateway cannot be an open relay. A 250 is sent only after the engine transaction has committed.
 */
export function createSmtpServer(d: SmtpDeps): SMTPServer {
  const limits = { ...DEFAULT_LIMITS, ...d.limits };
  const throttle = d.throttle ?? new AuthThrottle();
  const perIp = new Map<string, number>();
  const log = d.log ?? (() => undefined);

  const opts: SMTPServerOptions = {
    secure: d.implicitTls,
    key: d.tls.key,
    cert: d.tls.cert,
    name: d.hostname ?? 'smtp',
    banner: 'DdotsMail ESMTP',
    authMethods: ['PLAIN', 'LOGIN'],
    authOptional: false,
    allowInsecureAuth: false,
    disabledCommands: d.implicitTls ? ['STARTTLS'] : [],
    size: limits.maxMessageBytes,
    maxClients: limits.maxClients,
    socketTimeout: limits.socketTimeoutMs,
    closeTimeout: 5_000,
    hideSize: false,
    lmtp: false,
    onConnect(session, cb) {
      const ip = session.remoteAddress;
      const n = (perIp.get(ip) ?? 0) + 1;
      if (n > limits.maxConnectionsPerIp) return cb(reject(421, '4.7.0', 'Too many connections'));
      perIp.set(ip, n);
      // Plain-text sessions must not even see AUTH; it is enabled once TLS is active (onSecure).
      if (!d.implicitTls) (session as { disabledCommands?: string[] }).disabledCommands = ['AUTH'];
      cb();
    },
    onSecure(_socket, session, cb) {
      (session as { disabledCommands?: string[] }).disabledCommands = [];
      cb();
    },
    onClose(session) {
      const ip = session.remoteAddress;
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n <= 0) perIp.delete(ip);
      else perIp.set(ip, n);
    },
    async onAuth(auth, session, cb) {
      const ip = session.remoteAddress;
      const username = String(auth.username ?? '');
      const wait = Math.max(throttle.lockedFor(`ip:${ip}`), throttle.lockedFor(`user:${username}`));
      if (wait > 0) {
        log('smtp.auth.throttled', { ip });
        return cb(reject(454, '4.7.0', 'Too many failed attempts, try again later'));
      }
      try {
        const p = await authenticateSmtp(d.db, d.pepper, username, String(auth.password ?? ''));
        if (!p) {
          throttle.fail(`ip:${ip}`);
          throttle.fail(`user:${username}`);
          log('smtp.auth.failed', { ip });
          return cb(reject(535, '5.7.8', 'Authentication credentials invalid'));
        }
        throttle.success(`ip:${ip}`);
        throttle.success(`user:${username}`);
        void withTenant(d.db, { orgId: p.orgId }, (tx) =>
          tx
            .update(schema.smtpCredentials)
            .set({ lastUsedAt: new Date() })
            .where(eq(schema.smtpCredentials.id, p.credentialId)),
        ).catch(() => undefined);
        cb(null, { user: p });
      } catch {
        cb(reject(454, '4.7.0', 'Temporary authentication failure'));
      }
    },
    async onMailFrom(address, session, cb) {
      const p = (session as Session).user;
      if (!p) return cb(reject(530, '5.7.0', 'Authentication required'));
      const domain = fromDomain(address.address);
      try {
        const ok =
          domain &&
          (await withTenant(d.db, { orgId: p.orgId }, (tx) =>
            isVerifiedSender(tx, p.orgId, p.projectId, domain),
          ));
        // Sandbox environments are not gated, like the HTTP API.
        const sandbox = ok ? false : await isSandbox(d.db, p);
        if (!ok && !sandbox)
          return cb(reject(550, '5.7.1', 'Sender domain is not verified for this credential'));
        cb();
      } catch {
        cb(reject(451, '4.3.0', 'Temporary failure, try again later'));
      }
    },
    onRcptTo(address, session, cb) {
      if (!(session as Session).user) return cb(reject(530, '5.7.0', 'Authentication required'));
      if (session.envelope.rcptTo.length >= limits.maxRecipients)
        return cb(reject(452, '4.5.3', 'Too many recipients'));
      cb();
    },
    onData(stream, session, cb) {
      const s = session as Session;
      const p = s.user;
      if (!p) {
        stream.resume();
        return cb(reject(530, '5.7.0', 'Authentication required'));
      }
      s.messages = (s.messages ?? 0) + 1;
      if (s.messages > limits.maxMessagesPerConnection) {
        stream.resume();
        return cb(reject(421, '4.7.0', 'Too many messages on this connection'));
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      let tooBig = false;
      stream.on('data', (c: Buffer) => {
        bytes += c.length;
        if (bytes <= limits.maxMessageBytes) chunks.push(c);
        else tooBig = true; // keep draining, never buffer past the cap
      });
      stream.on('end', () => {
        void (async () => {
          if (tooBig || (stream as unknown as { sizeExceeded?: boolean }).sizeExceeded)
            return cb(reject(552, '5.3.4', 'Message too large'));
          try {
            const rcpt = session.envelope.rcptTo.map((r) => r.address);
            const { input, messageId } = await mimeToInput(Buffer.concat(chunks), rcpt);
            const res = await submitEmail(
              d.db,
              {
                orgId: p.orgId,
                projectId: p.projectId,
                environmentId: p.environmentId,
                apiKeyId: null,
                source: 'smtp',
                idempotencyKey: messageId
                  ? `smtp-${p.credentialId}-${createHash('sha256').update(messageId).digest('hex')}`
                  : undefined,
              },
              input,
            );
            log('smtp.accepted', { id: res.body.id, recipients: res.body.recipients.length });
            cb(null, `2.0.0 Queued as ${res.body.id}`);
          } catch (e) {
            cb(mapError(e));
          }
        })();
      });
    },
  };
  return new SMTPServer(opts);
}

async function isSandbox(db: Db, p: SmtpPrincipal): Promise<boolean> {
  const [env] = await withTenant(db, { orgId: p.orgId }, (tx) =>
    tx
      .select({ sandbox: schema.environments.sandbox })
      .from(schema.environments)
      .where(eq(schema.environments.id, p.environmentId)),
  );
  return env?.sandbox === true;
}

/** Retryable conditions are 4xx, policy and validation failures are 5xx. */
function mapError(e: unknown): Error {
  if (e instanceof MimeRejected) return reject(e.smtpCode, e.enhanced, e.message);
  if (e instanceof DomainNotVerifiedError)
    return reject(550, '5.7.1', 'Sender domain is not verified for this credential');
  if (e instanceof QuotaExceededError)
    return reject(452, '4.5.3', 'Sending limit reached, try again later');
  if (e instanceof AccountSuspendedError) return reject(554, '5.7.1', 'Account suspended');
  if (e instanceof IdempotencyConflictError) return reject(554, '5.6.0', e.message);
  if (e instanceof InvalidEnvironmentError)
    return reject(535, '5.7.8', 'Credential is no longer valid');
  return reject(451, '4.3.0', 'Temporary failure, try again later');
}
