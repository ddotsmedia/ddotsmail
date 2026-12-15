import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { sealSecret } from '@ddotmail/engine';
import { startWorker, type RunningWorker } from './runtime.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:4511';
const SECRET = 'worker-direct-test-secret-0123456789';
const BOUNCE_DOMAIN = 'bounces.ddotsmail.test';
let t: TestDb;
let w: RunningWorker;
let sink: SMTPServer;
const received: { from: string; to: string[]; raw: string; ehlo: string }[] = [];

beforeAll(async () => {
  t = await createTestDb();
  // Stands in for every recipient's MX: the resolver below points all domains at it.
  sink = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    onRcptTo(a, _s, cb) {
      if (a.address.startsWith('nobody@'))
        return cb(Object.assign(new Error('5.1.1 User unknown'), { responseCode: 550 }));
      cb();
    },
    onData(stream, s, cb) {
      let raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      stream.on('end', () => {
        received.push({
          from: (s.envelope.mailFrom as { address: string }).address,
          to: s.envelope.rcptTo.map((r) => r.address),
          raw,
          ehlo: s.hostNameAppearsAs,
        });
        cb();
      });
    },
  });
  const sinkPort = await new Promise<number>((res) =>
    sink.listen(0, '127.0.0.1', () => res((sink.server.address() as { port: number }).port)),
  );
  const adminUrl = new URL(t.ownerUrl);
  adminUrl.username = 'ddotmail_admin';
  adminUrl.password = 'ddotmail_test_pw';
  w = await startWorker({
    databaseAdminUrl: adminUrl.toString(),
    redisUrl: REDIS_URL,
    production: true,
    authSecret: SECRET,
    providerOrder: ['direct'],
    direct: {
      ehloName: 'mail.ddotsmail.test',
      bounceDomain: BOUNCE_DOMAIN,
      resolver: {
        resolveMx: async (d) => [{ exchange: `mx.${d}`, priority: 10 }],
        resolve4: async () => ['127.0.0.1'],
      },
      port: sinkPort,
      allowPrivateTargets: true,
    },
    bounceMx: { port: 0, host: '127.0.0.1' },
    webhookPoster: async () => ({ status: 200 }),
    intervals: { relayMs: 100, dueMs: 200, sweepMs: 500 },
  });
});
afterAll(async () => {
  await w?.stop();
  sink?.close();
  await t?.close();
});

const waitFor = async (fn: () => Promise<boolean>, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const stateOf = async (id: string) =>
  (await t.admin.select().from(schema.emailRecipients).where(eq(schema.emailRecipients.id, id)))[0]
    ?.state;

describe('direct delivery end to end (no third-party provider)', () => {
  it('delivers DKIM-signed with a VERP return path, records sync rejects, and processes an async DSN', async () => {
    const orgId = uuidv7(),
      projectId = uuidv7(),
      environmentId = uuidv7(),
      messageId = uuidv7(),
      okId = uuidv7(),
      badId = uuidv7();
    await t.admin.insert(schema.organizations).values({ id: orgId, name: 'D', slug: 'd-test' });
    await t.admin
      .insert(schema.projects)
      .values({ id: projectId, organizationId: orgId, name: 'P', slug: 'p' });
    await t.admin
      .insert(schema.environments)
      .values({ id: environmentId, organizationId: orgId, projectId, name: 'production' });
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    await t.admin.insert(schema.domains).values({
      organizationId: orgId,
      projectId,
      name: 'acme.test',
      status: 'verified',
      verificationToken: 't',
      dkimSelector: 'ddotmail',
      dkimPublicKey: 'pub',
      dkimPrivateKeyEnc: sealSecret(
        privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        SECRET,
      ),
    });
    await t.admin.insert(schema.emailMessages).values({
      id: messageId,
      organizationId: orgId,
      projectId,
      environmentId,
      fromAddress: 'Acme <hello@acme.test>',
      subject: 'Welcome',
      text: 'Hello',
    });
    await t.admin.insert(schema.emailRecipients).values([
      {
        id: okId,
        organizationId: orgId,
        messageId,
        type: 'to',
        address: 'user@gmail.test',
        nextAttemptAt: new Date(),
      },
      {
        id: badId,
        organizationId: orgId,
        messageId,
        type: 'to',
        address: 'nobody@gmail.test',
        nextAttemptAt: new Date(),
      },
    ]);
    await t.admin.insert(schema.outboxEvents).values({
      organizationId: orgId,
      aggregateType: 'email_message',
      aggregateId: messageId,
      topic: 'email.submitted',
    });

    expect(
      await waitFor(
        async () => (await stateOf(okId)) === 'delivered' && (await stateOf(badId)) === 'failed',
      ),
    ).toBe(true);
    expect(received).toHaveLength(1);
    const m = received[0]!;
    expect(m.to).toEqual(['user@gmail.test']);
    expect(m.ehlo).toBe('mail.ddotsmail.test');
    expect(m.from).toMatch(
      new RegExp(`^b-[0-9a-f]{32}-[0-9a-z]{12}@${BOUNCE_DOMAIN.replace(/\./g, '\\.')}$`),
    );
    expect(m.raw).toMatch(/^DKIM-Signature: [^]*?d=acme\.test;[^]*?s=ddotmail;/m);
    const sup = await t.admin
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, orgId));
    expect(sup.map((s) => [s.address, s.reason])).toEqual([['nobody@gmail.test', 'hard_bounce']]);

    // Later, the receiving system sends a DSN for the delivered recipient to its VERP address.
    const bounce = nodemailer.createTransport({
      host: '127.0.0.1',
      port: w.bouncePort()!,
      secure: false,
      ignoreTLS: true,
    });
    await bounce.sendMail({
      envelope: { from: '', to: [m.from] },
      raw: [
        `From: MAILER-DAEMON@gmail.test`,
        `To: ${m.from}`,
        'Subject: Delivery Status Notification (Failure)',
        'Content-Type: multipart/report; report-type=delivery-status; boundary="B"',
        '',
        '--B',
        'Content-Type: message/delivery-status',
        '',
        'Reporting-MTA: dns; mx.gmail.test',
        '',
        'Final-Recipient: rfc822; user@gmail.test',
        'Action: failed',
        'Status: 5.1.1',
        '',
        '--B--',
        '',
      ].join('\r\n'),
    });
    expect(await stateOf(okId)).toBe('bounced');
    const sup2 = await t.admin
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, orgId));
    expect(sup2.map((s) => s.address).sort()).toEqual(['nobody@gmail.test', 'user@gmail.test']);

    // The listener is not a relay and refuses unsigned addresses at the bounce domain.
    await expect(
      bounce.sendMail({
        envelope: { from: 'x@evil.test', to: ['victim@elsewhere.test'] },
        raw: 'Subject: x\r\n\r\nx',
      }),
    ).rejects.toMatchObject({ responseCode: 550 });
    await expect(
      bounce.sendMail({
        envelope: {
          from: 'x@evil.test',
          to: [`b-${'0'.repeat(32)}-aaaaaaaaaaaa@${BOUNCE_DOMAIN}`],
        },
        raw: 'Subject: x\r\n\r\nx',
      }),
    ).rejects.toMatchObject({ responseCode: 550 });
    bounce.close();
  }, 30_000);
});
