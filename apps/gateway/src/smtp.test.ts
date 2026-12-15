import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import nodemailer from 'nodemailer';
import type { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { generateSmtpCredential, smtpPepper } from '@ddotmail/engine';
import { createSmtpServer } from './smtp.js';
import { AuthThrottle } from './throttle.js';

const PEPPER = smtpPepper('gateway-test-secret-gateway-test-secret');
let t: TestDb;
let tls: { key: Buffer; cert: Buffer };
let starttls: SMTPServer;
let implicit: SMTPServer;
let stPort: number;
let imPort: number;
let orgId: string;
let projectId: string;
let envId: string;
let cred: { username: string; password: string; id: string };

const listen = (s: SMTPServer) =>
  new Promise<number>((res) =>
    s.listen(0, '127.0.0.1', () => res((s.server.address() as AddressInfo).port)),
  );

async function addCredential(name: string) {
  const c = generateSmtpCredential(PEPPER);
  const [row] = await t.admin
    .insert(schema.smtpCredentials)
    .values({
      organizationId: orgId,
      projectId,
      environmentId: envId,
      name,
      username: c.username,
      passwordHash: c.hash,
    })
    .returning();
  return { username: c.username, password: c.password, id: row!.id };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ddm-tls-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      join(dir, 'k.pem'),
      '-out',
      join(dir, 'c.pem'),
      '-days',
      '2',
      '-subj',
      '/CN=localhost',
    ],
    { stdio: 'ignore' },
  );
  tls = { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
  t = await createTestDb();
  orgId = uuidv7();
  projectId = uuidv7();
  envId = uuidv7();
  await t.admin.insert(schema.organizations).values({ id: orgId, name: 'S', slug: 'smtp-org' });
  await t.admin
    .insert(schema.projects)
    .values({ id: projectId, organizationId: orgId, name: 'P', slug: 'p' });
  await t.admin
    .insert(schema.environments)
    .values({ id: envId, organizationId: orgId, projectId, name: 'production' });
  await t.admin.insert(schema.domains).values({
    organizationId: orgId,
    projectId,
    name: 'acme.dev',
    status: 'verified',
    verifiedAt: new Date(),
    verificationToken: 'x',
    dkimPublicKey: 'x',
    dkimPrivateKeyEnc: 'x',
  });
  cred = await addCredential('main');
  const common = { db: t.app, pepper: PEPPER, tls, limits: { maxMessageBytes: 200_000 } };
  starttls = createSmtpServer({
    ...common,
    implicitTls: false,
    throttle: new AuthThrottle({ freeAttempts: 3, baseMs: 60_000 }),
  });
  implicit = createSmtpServer({ ...common, implicitTls: true });
  stPort = await listen(starttls);
  imPort = await listen(implicit);
});
afterAll(async () => {
  await new Promise((r) => starttls?.close(() => r(null)));
  await new Promise((r) => implicit?.close(() => r(null)));
  await t?.close();
});

const client = (port: number, secure: boolean, user = cred.username, pass = cred.password) =>
  nodemailer.createTransport({
    host: '127.0.0.1',
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: false },
    logger: false,
  });
const mail = (over: Record<string, unknown> = {}) => ({
  from: 'Acme <hello@acme.dev>',
  to: 'a@example.com',
  cc: 'c@example.com',
  bcc: 'hidden@example.com',
  subject: 'Hi',
  text: 'hello',
  html: '<p>hello</p>',
  ...over,
});
const fail = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: { responseCode?: number; response?: string }) => e,
  ))!;

describe('SMTP submission', () => {
  it('accepts a message over STARTTLS and queues it through the same engine as the API', async () => {
    const info = await client(stPort, false).sendMail(mail());
    expect(info.response).toMatch(/^250 2\.0\.0 Queued as /);
    const id = /Queued as (\S+)/.exec(info.response)![1]!;
    const [msg] = await t.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, id));
    expect(msg).toMatchObject({
      source: 'smtp',
      status: 'accepted',
      fromAddress: 'Acme <hello@acme.dev>',
      subject: 'Hi',
      environmentId: envId,
    });
    const rs = await t.admin
      .select()
      .from(schema.emailRecipients)
      .where(eq(schema.emailRecipients.messageId, id));
    expect(rs.map((r) => `${r.type}:${r.address}:${r.state}`).sort()).toEqual([
      'bcc:hidden@example.com:queued',
      'cc:c@example.com:queued',
      'to:a@example.com:queued',
    ]);
    expect(JSON.stringify(msg!.headers)).not.toMatch(/hidden@/);
    const outbox = await t.admin.select().from(schema.outboxEvents);
    expect(outbox.some((o) => (o.payload as { messageId: string }).messageId === id)).toBe(true);
  });

  it('accepts on the implicit-TLS port too', async () => {
    const info = await client(imPort, true).sendMail(mail({ cc: undefined, bcc: undefined }));
    expect(info.response).toMatch(/Queued as/);
  });

  it('never offers AUTH or accepts commands before TLS', async () => {
    const lines: string[] = [];
    await new Promise<void>((resolve) => {
      const s = connect(stPort, '127.0.0.1');
      s.setEncoding('utf8');
      s.on('data', (d: string) => lines.push(d));
      s.once('data', () => {
        s.write('EHLO test\r\n');
        setTimeout(() => s.write('MAIL FROM:<hello@acme.dev>\r\n'), 150);
        setTimeout(
          () =>
            s.write(
              `AUTH PLAIN ${Buffer.from(`\0${cred.username}\0${cred.password}`).toString('base64')}\r\n`,
            ),
          300,
        );
        setTimeout(() => {
          s.end();
          resolve();
        }, 600);
      });
    });
    const all = lines.join('');
    expect(all).toContain('STARTTLS');
    expect(all).not.toMatch(/AUTH (PLAIN|LOGIN)/);
    expect(all).not.toMatch(/\n235 /);
    expect(all).toMatch(/530 /);
    expect(all).not.toMatch(/nodemailer|smtp-server|node\.js/i);
  });

  it('refuses unauthenticated mail (no open relay)', async () => {
    const c = nodemailer.createTransport({
      host: '127.0.0.1',
      port: stPort,
      secure: false,
      requireTLS: true,
      tls: { rejectUnauthorized: false },
    });
    const e = await fail(c.sendMail(mail()));
    expect(e.responseCode).toBeGreaterThanOrEqual(500);
    expect(e.responseCode).toBeLessThan(600);
    const none = await t.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.subject, 'relay-attempt'));
    expect(none).toHaveLength(0);
  });

  it('rejects an unverified sender domain at MAIL FROM and a mismatched header From at DATA', async () => {
    const c = client(imPort, true);
    expect((await fail(c.sendMail(mail({ from: 'x@evil.example' })))).responseCode).toBe(550);
    const spoof = await fail(
      c.sendMail({
        envelope: { from: 'hello@acme.dev', to: ['a@example.com'] },
        raw: 'From: ceo@bank.example\r\nTo: a@example.com\r\nSubject: spoof\r\n\r\nhi',
      }),
    );
    expect(spoof.responseCode).toBe(550);
    const subdomain = await c.sendMail(mail({ from: 'x@news.acme.dev' }));
    expect(subdomain.response).toMatch(/Queued/);
    const lookalike = await fail(c.sendMail(mail({ from: 'x@evilacme.dev' })));
    expect(lookalike.responseCode).toBe(550);
  });

  it('wrong credentials get 535, then are locked out even with the right password', async () => {
    for (let i = 0; i < 3; i++) {
      const e = await fail(client(stPort, false, cred.username, 'wrong').sendMail(mail()));
      expect(e.responseCode).toBe(535);
    }
    const locked = await fail(client(stPort, false).sendMail(mail()));
    expect(locked.responseCode).toBe(454);
    // the other listener has its own throttle, so the account itself still works
    expect((await client(imPort, true).sendMail(mail())).response).toMatch(/Queued/);
  });

  it('revoked credentials are refused', async () => {
    const c = await addCredential('to-revoke');
    expect((await client(imPort, true, c.username, c.password).sendMail(mail())).response).toMatch(
      /Queued/,
    );
    await t.admin
      .update(schema.smtpCredentials)
      .set({ revokedAt: new Date() })
      .where(eq(schema.smtpCredentials.id, c.id));
    expect(
      (await fail(client(imPort, true, c.username, c.password).sendMail(mail()))).responseCode,
    ).toBe(535);
    expect(
      (await fail(client(imPort, true, 'smtp_doesnotexist', 'x').sendMail(mail()))).responseCode,
    ).toBe(535);
  });

  it('enforces recipient and size limits', async () => {
    const c = client(imPort, true);
    const many = Array.from({ length: 51 }, (_, i) => `r${i}@example.com`);
    const info = await c.sendMail({
      envelope: { from: 'hello@acme.dev', to: many },
      raw: 'From: hello@acme.dev\r\nTo: r0@example.com\r\nSubject: many\r\n\r\nbody',
    });
    expect(info.accepted).toHaveLength(50);
    expect(info.rejected).toEqual(['r50@example.com']);
    const big = await fail(c.sendMail(mail({ text: 'x'.repeat(300_000), html: undefined })));
    expect(big.responseCode).toBe(552);
  });

  it('rejects malformed MIME and attachments without creating messages', async () => {
    const c = client(imPort, true);
    const before = (await t.admin.select().from(schema.emailMessages)).length;
    const noFrom = await fail(
      c.sendMail({
        envelope: { from: 'hello@acme.dev', to: ['a@example.com'] },
        raw: 'Subject: nofrom\r\n\r\nbody',
      }),
    );
    expect(noFrom.responseCode).toBe(554);
    const garbage = await fail(
      c.sendMail({
        envelope: { from: 'hello@acme.dev', to: ['a@example.com'] },
        raw: '\u0000\u0001\u0002 not mime at all',
      }),
    );
    expect(garbage.responseCode).toBe(554);
    const att = await fail(
      c.sendMail(mail({ attachments: [{ filename: 'a.txt', content: 'x' }] })),
    );
    expect(att.responseCode).toBe(554);
    expect((await t.admin.select().from(schema.emailMessages)).length).toBe(before);
  });

  it('header injection in the message cannot add recipients or headers', async () => {
    const raw =
      'From: hello@acme.dev\r\nTo: a@example.com\r\nSubject: hi\r\nX-Ok: 1\r\nBcc: attacker@evil.example\r\nContent-Type: text/plain\r\n\r\nbody';
    const info = await client(imPort, true).sendMail({
      envelope: { from: 'hello@acme.dev', to: ['a@example.com'] },
      raw,
    });
    const id = /Queued as (\S+)/.exec(info.response)![1]!;
    const rs = await t.admin
      .select()
      .from(schema.emailRecipients)
      .where(eq(schema.emailRecipients.messageId, id));
    expect(rs.map((r) => r.address)).toEqual(['a@example.com']);
  });

  it('a repeated Message-ID returns the original message instead of a duplicate', async () => {
    const m = mail({ messageId: `<${uuidv7()}@acme.dev>`, subject: 'idem' });
    const c = client(imPort, true);
    const a = await c.sendMail(m);
    const b = await c.sendMail(m);
    const idOf = (r: string) => /Queued as (\S+)/.exec(r)![1];
    expect(idOf(b.response)).toBe(idOf(a.response));
    const rows = await t.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.subject, 'idem'));
    expect(rows).toHaveLength(1);
  });

  it('suppressed recipients are handled by the engine, not sent', async () => {
    await t.admin
      .insert(schema.suppressions)
      .values({ organizationId: orgId, address: 'bounced@example.com', reason: 'hard_bounce' });
    const info = await client(imPort, true).sendMail(
      mail({ to: 'bounced@example.com', cc: undefined, bcc: undefined }),
    );
    const id = /Queued as (\S+)/.exec(info.response)![1]!;
    const [r] = await t.admin
      .select()
      .from(schema.emailRecipients)
      .where(eq(schema.emailRecipients.messageId, id));
    expect(r!.state).toBe('suppressed');
  });
});

describe('connection abuse', () => {
  it('caps concurrent connections per IP and releases them on close', async () => {
    const small = createSmtpServer({
      db: t.app,
      pepper: PEPPER,
      tls,
      implicitTls: false,
      limits: { maxConnectionsPerIp: 2 },
    });
    const port = await listen(small);
    const open = () =>
      new Promise<string>((resolve) => {
        const s = connect(port, '127.0.0.1');
        s.setEncoding('utf8');
        s.once('data', (d: string) => resolve(d));
        sockets.push(s);
      });
    const sockets: ReturnType<typeof connect>[] = [];
    const a = await open();
    const b = await open();
    const c = await open();
    expect(a).toMatch(/^220/);
    expect(b).toMatch(/^220/);
    expect(c).toMatch(/^421/);
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => setTimeout(r, 200));
    expect(await open()).toMatch(/^220/);
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => small.close(() => r(null)));
  });

  it('drops idle connections', async () => {
    const quick = createSmtpServer({
      db: t.app,
      pepper: PEPPER,
      tls,
      implicitTls: false,
      limits: { socketTimeoutMs: 300 },
    });
    const port = await listen(quick);
    const closed = await new Promise<boolean>((resolve) => {
      const s = connect(port, '127.0.0.1');
      s.resume();
      s.on('close', () => resolve(true));
      setTimeout(() => resolve(false), 3000);
    });
    expect(closed).toBe(true);
    await new Promise((r) => quick.close(() => r(null)));
  });
});
