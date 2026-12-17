import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createFixture, seedMessage, type Fixture } from '../engine.support.js';
import { sealSecret } from '../webhooks/crypto.js';
import { createDirectDeps } from '../direct.js';
import { handleInboundReport, parseInbound, parseVerp, verpAddress } from './index.js';

const SECRET = 'test-secret-0123456789abcdef0123456789';
const BD = 'bounces.ddotsmail.test';
const cfg = { secret: SECRET, bounceDomain: BD };

const dsn = (to: string, rcpt: string, status: string, action = 'failed') =>
  [
    `To: ${to}`,
    'Subject: Undelivered Mail Returned to Sender',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="XX"',
    '',
    '--XX',
    'Content-Type: text/plain',
    '',
    'I am sorry to inform you...',
    '--XX',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mx.example.net',
    '',
    `Final-Recipient: rfc822; ${rcpt}`,
    `Action: ${action}`,
    `Status: ${status}`,
    'Diagnostic-Code: smtp; 550 5.1.1 user unknown',
    '',
    '--XX--',
  ].join('\r\n');

const arf = (returnPath: string) =>
  [
    'Content-Type: multipart/report; report-type=feedback-report; boundary="YY"',
    '',
    '--YY',
    'Content-Type: message/feedback-report',
    '',
    'Feedback-Type: abuse',
    'Version: 1',
    '',
    '--YY',
    'Content-Type: text/rfc822-headers',
    '',
    `Return-Path: <${returnPath}>`,
    'Message-ID: <msg-1@acme.test>',
    '--YY--',
  ].join('\r\n');

describe('VERP', () => {
  it('round-trips a recipient id and rejects forgeries and other domains', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const a = verpAddress(id, SECRET, BD);
    expect(a.split('@')[0]!.length).toBeLessThanOrEqual(64);
    expect(parseVerp(a, SECRET, BD)).toBe(id);
    expect(parseVerp(a.toUpperCase().replace(BD.toUpperCase(), BD), SECRET, BD)).toBe(id);
    expect(parseVerp(a, 'another-secret-0123456789abcdef01234', BD)).toBeNull();
    expect(parseVerp(a.replace(BD, 'evil.test'), SECRET, BD)).toBeNull();
    expect(parseVerp(`b-${'0'.repeat(32)}-aaaaaaaaaaaa@${BD}`, SECRET, BD)).toBeNull();
  });
});

describe('parseInbound', () => {
  it('reads DSN and ARF reports and ignores other mail', () => {
    expect(parseInbound(dsn('x', 'a@b.test', '5.1.1'))).toEqual({
      kind: 'dsn',
      recipients: [{ finalRecipient: 'a@b.test', action: 'failed', status: '5.1.1' }],
    });
    expect(parseInbound(arf('b-x@y'))).toMatchObject({
      kind: 'arf',
      feedbackType: 'abuse',
      originalReturnPath: 'b-x@y',
    });
    expect(parseInbound('Subject: Out of office\r\n\r\nI am away').kind).toBe('unknown');
  });
});

describe('handleInboundReport', () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await createFixture();
  });
  afterAll(async () => {
    await f?.t.close();
  });
  const state = async (id: string) =>
    (
      await f.t.admin.select().from(schema.emailRecipients).where(eq(schema.emailRecipients.id, id))
    )[0]!.state;
  const sent = async (to: string[]) => {
    const m = await seedMessage(f.t.admin, f, { to });
    await f.t.admin
      .update(schema.emailRecipients)
      .set({ state: 'delivered' })
      .where(eq(schema.emailRecipients.messageId, m.messageId));
    return m;
  };

  it('a hard DSN bounces and suppresses; a duplicate is ignored; a soft one does not suppress', async () => {
    const m = await sent(['gone@dsn.test', 'full@dsn.test']);
    const [gone, full] = m.recipientIds as [string, string];
    const r = await handleInboundReport(f.t.admin, cfg, {
      rcptTo: verpAddress(gone, SECRET, BD),
      raw: dsn('x', 'gone@dsn.test', '5.1.1'),
    });
    expect(r).toMatchObject({ handled: true, type: 'bounced', result: { applied: true } });
    expect(await state(gone)).toBe('bounced');
    const again = await handleInboundReport(f.t.admin, cfg, {
      rcptTo: verpAddress(gone, SECRET, BD),
      raw: dsn('x', 'gone@dsn.test', '5.1.1'),
    });
    expect(again).toMatchObject({ handled: true, result: { applied: false, reason: 'duplicate' } });
    await handleInboundReport(f.t.admin, cfg, {
      rcptTo: verpAddress(full, SECRET, BD),
      raw: dsn('x', 'full@dsn.test', '5.2.2'),
    });
    const sup = (
      await f.t.admin
        .select()
        .from(schema.suppressions)
        .where(eq(schema.suppressions.organizationId, f.orgId))
    )
      .filter((s) => s.address.endsWith('@dsn.test'))
      .map((s) => [s.address, s.reason]);
    expect(sup).toEqual([['gone@dsn.test', 'hard_bounce']]);
  });

  it('delay notices, forged addresses and non-reports change nothing', async () => {
    const m = await sent(['slow@dsn2.test']);
    const id = m.recipientIds[0]!;
    expect(
      await handleInboundReport(f.t.admin, cfg, {
        rcptTo: verpAddress(id, SECRET, BD),
        raw: dsn('x', 'slow@dsn2.test', '4.4.7', 'delayed'),
      }),
    ).toMatchObject({ handled: false, reason: 'delayed' });
    expect(
      await handleInboundReport(f.t.admin, cfg, {
        rcptTo: verpAddress(id, 'wrong-secret-0123456789abcdef0123456', BD),
        raw: dsn('x', 'slow@dsn2.test', '5.1.1'),
      }),
    ).toMatchObject({ handled: false, reason: 'not_ours' });
    expect(
      await handleInboundReport(f.t.admin, cfg, {
        rcptTo: verpAddress(id, SECRET, BD),
        raw: 'Subject: hi\r\n\r\nthanks!',
      }),
    ).toMatchObject({ handled: false, reason: 'not_a_report' });
    expect(await state(id)).toBe('delivered');
  });

  it('an ARF complaint sent to the feedback address is matched through the original Return-Path', async () => {
    const m = await sent(['angry@arf.test']);
    const id = m.recipientIds[0]!;
    const r = await handleInboundReport(f.t.admin, cfg, {
      rcptTo: `fbl@${BD}`,
      raw: arf(verpAddress(id, SECRET, BD)),
    });
    expect(r).toMatchObject({ handled: true, type: 'complained' });
    expect(await state(id)).toBe('complained');
  });

  it('direct deps sign only with a verified domain of the same organization', async () => {
    await f.t.admin.insert(schema.domains).values({
      organizationId: f.orgId,
      projectId: f.projectId,
      name: 'signed.test',
      status: 'verified',
      verificationToken: 't',
      dkimSelector: 'ddotmail',
      dkimPublicKey: 'pub',
      dkimPrivateKeyEnc: sealSecret('PEM-KEY', SECRET),
    });
    const deps = createDirectDeps({ db: f.t.admin, authSecret: SECRET, bounceDomain: BD });
    const base = { from: 'a@signed.test', to: ['x@y.test'], subject: 's', idempotencyKey: 'k' };
    expect(await deps.dkimFor({ ...base, organizationId: f.orgId }, 'signed.test')).toEqual({
      domainName: 'signed.test',
      keySelector: 'ddotmail',
      privateKey: 'PEM-KEY',
    });
    expect(
      await deps.dkimFor(
        { ...base, organizationId: '00000000-0000-7000-8000-000000000000' },
        'signed.test',
      ),
    ).toBeNull();
    expect(await deps.dkimFor({ ...base, organizationId: f.orgId }, 'other.test')).toBeNull();
    const rid = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(
      parseVerp(
        deps.returnPath({ ...base, recipientIds: { 'x@y.test': rid } }, 'X@y.test'),
        SECRET,
        BD,
      ),
    ).toBe(rid);
  });
});
