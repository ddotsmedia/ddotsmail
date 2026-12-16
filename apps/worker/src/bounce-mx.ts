import { SMTPServer } from 'smtp-server';
import type { Db } from '@ddotmail/db';
import { handleInboundReport, parseVerp, type BounceConfig } from '@ddotmail/engine';

export type BounceMxConfig = BounceConfig & {
  db: Db;
  /** Name in the greeting; the bounce domain's MX host. */
  hostname: string;
  tls?: { key: Buffer | string; cert: Buffer | string };
  maxBytes?: number;
  log?: (event: string, fields: Record<string, unknown>) => void;
};

/** Local parts at the bounce domain that accept reports without a VERP signature. */
const FIXED = new Set(['fbl', 'abuse', 'postmaster']);

/**
 * Receive-only SMTP listener for the bounce domain (the Return-Path of every direct message):
 * delivery status notifications and ARF complaints. It accepts mail only for signed VERP
 * addresses and a few fixed role names at that one domain, never relays, never stores bodies,
 * and answers 250 only after the report was applied (or recognized as nothing to do).
 */
export function createBounceMx(c: BounceMxConfig): SMTPServer {
  const log = c.log ?? ((e, f) => console.log(`[bounce-mx] ${e}`, JSON.stringify(f)));
  const max = c.maxBytes ?? 512 * 1024;
  const reject = (code: number, msg: string) =>
    Object.assign(new Error(msg), { responseCode: code });
  return new SMTPServer({
    name: c.hostname,
    banner: 'DdotsMail bounce handler',
    authOptional: true,
    disabledCommands: c.tls ? ['AUTH'] : ['AUTH', 'STARTTLS'],
    ...(c.tls ? { key: c.tls.key, cert: c.tls.cert } : {}),
    size: max,
    maxClients: 100,
    socketTimeout: 60_000,
    logger: false,
    onRcptTo(addr, session, cb) {
      const a = addr.address.toLowerCase();
      const at = a.lastIndexOf('@');
      const local = a.slice(0, at);
      if (a.slice(at + 1) !== c.bounceDomain.toLowerCase())
        return cb(reject(550, '5.7.1 Relay not permitted'));
      if (!FIXED.has(local) && !parseVerp(a, c.secret, c.bounceDomain))
        return cb(reject(550, '5.1.1 No such recipient'));
      if (session.envelope.rcptTo.length >= 10) return cb(reject(452, '4.5.3 Too many recipients'));
      cb();
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on('data', (b: Buffer) => {
        size += b.length;
        if (size <= max) chunks.push(b);
      });
      stream.on('end', () => {
        if ((stream as unknown as { sizeExceeded?: boolean }).sizeExceeded || size > max)
          return cb(reject(552, '5.3.4 Message too big'));
        const raw = Buffer.concat(chunks).toString('utf8');
        void (async () => {
          for (const r of session.envelope.rcptTo) {
            const out = await handleInboundReport(c.db, c, { rcptTo: r.address, raw });
            log(out.handled ? out.type : 'ignored', {
              reason: out.handled
                ? out.result.applied
                  ? 'applied'
                  : out.result.reason
                : out.reason,
            });
          }
        })().then(
          () => cb(),
          (e: Error) => {
            log('error', { message: e.message });
            cb(reject(451, '4.3.0 Temporary failure, try again later'));
          },
        );
      });
    },
  });
}
