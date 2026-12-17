import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SMTPServer } from 'smtp-server';
import { DirectMxAdapter, classifyRecipient, isPublicIPv4, type DirectResolver } from './direct.js';
import { DomainLimiter } from './limiter.js';

type Seen = { from: string; to: string[]; raw: string };
let seen: Seen[] = [];
let server: SMTPServer;
let port = 0;
const ehlo: string[] = [];

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    onMailFrom(_a, s, cb) {
      ehlo.push(s.hostNameAppearsAs);
      cb();
    },
    onRcptTo(a, _s, cb) {
      if (a.address.startsWith('nobody@'))
        return cb(Object.assign(new Error('5.1.1 User unknown'), { responseCode: 550 }));
      if (a.address.startsWith('later@'))
        return cb(Object.assign(new Error('4.2.1 Try later'), { responseCode: 451 }));
      if (a.address.startsWith('policy@'))
        return cb(Object.assign(new Error('5.7.1 Blocked by policy'), { responseCode: 554 }));
      cb();
    },
    onData(stream, s, cb) {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      stream.on('end', () => {
        seen.push({
          from: (s.envelope.mailFrom as { address: string }).address,
          to: s.envelope.rcptTo.map((r) => r.address),
          raw,
        });
        cb();
      });
    },
  });
  port = await new Promise<number>((res) =>
    server.listen(0, '127.0.0.1', () => res((server.server.address() as { port: number }).port)),
  );
});
afterAll(() => server.close());

const err = (code: string) => Object.assign(new Error(code), { code });
const resolver: DirectResolver = {
  async resolveMx(d) {
    if (d === 'nxdomain.test') throw err('ENOTFOUND');
    if (d === 'servfail.test') throw err('ESERVFAIL');
    if (d === 'nullmx.test') return [{ exchange: '', priority: 0 }];
    if (d === 'nomx.test') throw err('ENODATA');
    if (d === 'private.test') return [{ exchange: 'internal.private.test', priority: 10 }];
    return [
      { exchange: 'dead.mx.test', priority: 5 },
      { exchange: 'mx.test', priority: 10 },
    ];
  },
  async resolve4(h) {
    if (h === 'dead.mx.test') return ['127.0.0.2']; // nothing listens there on our port
    if (h === 'internal.private.test') return ['10.0.0.5'];
    if (h === 'nomx.test') return ['127.0.0.1'];
    return ['127.0.0.1'];
  },
};

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const make = (extra: Partial<ConstructorParameters<typeof DirectMxAdapter>[0]> = {}) =>
  new DirectMxAdapter({
    ehloName: 'mail.ddotsmail.test',
    returnPath: (_r, a) => `b-${a.split('@')[0]}@bounces.ddotsmail.test`,
    dkimFor: async (_r, d) => ({ domainName: d, keySelector: 'ddotmail', privateKey: pem }),
    resolver,
    port,
    timeoutMs: 2000,
    allowPrivateTargets: true,
    ...extra,
  });

const req = (to: string[], extra: object = {}) => ({
  from: 'Acme <hello@acme.test>',
  to,
  subject: 'Hello',
  text: 'Hi',
  idempotencyKey: 'msg-1',
  ...extra,
});

describe('DirectMxAdapter', () => {
  it('delivers to the MX, skipping a dead host, with DKIM, EHLO name and a per-recipient return path', async () => {
    seen = [];
    const r = await make().send(req(['a@one.test'], { bcc: ['secret@two.test'] }));
    expect(r.outcome).toBe('ok');
    expect(r.perRecipient?.['a@one.test']).toMatchObject({
      outcome: 'ok',
      smtpOutcome: 'destination_accepted',
    });
    expect(r.perRecipient?.['a@one.test']).not.toHaveProperty('delivered');
    expect(r.perRecipient?.['secret@two.test']).toMatchObject({ outcome: 'ok' });
    expect(seen.map((s) => [s.from, s.to])).toEqual(
      expect.arrayContaining([
        ['b-a@bounces.ddotsmail.test', ['a@one.test']],
        ['b-secret@bounces.ddotsmail.test', ['secret@two.test']],
      ]),
    );
    for (const s of seen) {
      expect(s.raw).toMatch(/^DKIM-Signature: [^]*?d=acme\.test;[^]*?s=ddotmail;/m);
      expect(s.raw).toContain('Message-ID: <msg-1@acme.test>');
      expect(s.raw).not.toMatch(/^Bcc:/im);
    }
    expect(ehlo).toContain('mail.ddotsmail.test');
  });

  it('reports each recipient separately: hard bounce, deferral, policy block', async () => {
    const r = await make().send(
      req(['ok@x.test', 'nobody@x.test', 'later@x.test', 'policy@x.test']),
    );
    expect(r.outcome).toBe('ok');
    expect(r.perRecipient?.['nobody@x.test']).toMatchObject({
      outcome: 'permanent',
      hardBounce: true,
      smtpStatus: '5.1.1',
    });
    expect(r.perRecipient?.['later@x.test']).toMatchObject({
      outcome: 'transient',
      code: 'smtp_451',
    });
    expect(r.perRecipient?.['policy@x.test']).toMatchObject({
      outcome: 'permanent',
      hardBounce: false,
    });
  });

  it('handles DNS: NXDOMAIN and null MX bounce, SERVFAIL defers, no MX falls back to the A record', async () => {
    expect(
      (await make().send(req(['a@nxdomain.test']))).perRecipient?.['a@nxdomain.test'],
    ).toMatchObject({ outcome: 'permanent', code: 'no_such_domain', hardBounce: true });
    expect((await make().send(req(['a@nullmx.test']))).outcome).toBe('permanent');
    expect((await make().send(req(['a@servfail.test']))).outcome).toBe('transient');
    expect((await make().send(req(['a@nomx.test']))).outcome).toBe('ok');
  });

  it('never connects to private addresses in production mode', async () => {
    const r = await make({ allowPrivateTargets: false }).send(req(['a@private.test']));
    expect(r).toMatchObject({ outcome: 'permanent', code: 'mx_no_address' });
  });

  it('defers when no MX host answers', async () => {
    const r = await make({ port: 1 }).send(req(['a@one.test']));
    expect(r.outcome).toBe('transient');
  });

  it('defers past the per-domain rate limit without connecting', async () => {
    const limiter = new DomainLimiter({ perMinute: 1, now: () => 0 });
    const a = make({ limiter });
    expect((await a.send(req(['a@rl.test']))).outcome).toBe('ok');
    const r = await a.send(req(['b@rl.test']));
    expect(r).toMatchObject({ outcome: 'transient', code: 'domain_rate_limited' });
    expect(r.outcome === 'transient' && r.retryAfterMs).toBeGreaterThan(0);
  });

  it('never copies SMTP response text into results', () => {
    const r = classifyRecipient({
      responseCode: 550,
      response: '550 5.1.1 <private@x.test> unknown',
    });
    expect(JSON.stringify(r)).not.toContain('private@');
  });

  it('classifies public and private IPv4', () => {
    expect(isPublicIPv4('8.8.8.8')).toBe(true);
    for (const ip of [
      '10.1.1.1',
      '127.0.0.1',
      '172.29.0.4',
      '192.168.1.1',
      '169.254.1.1',
      '100.64.0.1',
      '0.0.0.0',
    ])
      expect(isPublicIPv4(ip), ip).toBe(false);
  });
});
