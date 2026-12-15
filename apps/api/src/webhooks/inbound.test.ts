import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createTestApp, type TestApp } from '../test-app.js';
import { signSvix, verifySvix } from './svix.js';

const SECRET = `whsec_${Buffer.from('inbound-test-signing-key-32-bytes!').toString('base64')}`;
let t: TestApp;
let orgId: string;
let recipients: { id: string; address: string }[];
const PROVIDER_ID = 'prov_abc123';

beforeAll(async () => {
  t = await createTestApp({ resendWebhookSecret: SECRET });
  orgId = uuidv7();
  const projectId = uuidv7();
  const environmentId = uuidv7();
  const messageId = uuidv7();
  await t.db.admin.insert(schema.organizations).values({ id: orgId, name: 'I', slug: 'inb' });
  await t.db.admin
    .insert(schema.projects)
    .values({ id: projectId, organizationId: orgId, name: 'P', slug: 'p' });
  await t.db.admin
    .insert(schema.environments)
    .values({ id: environmentId, organizationId: orgId, projectId, name: 'production' });
  await t.db.admin.insert(schema.emailMessages).values({
    id: messageId,
    organizationId: orgId,
    projectId,
    environmentId,
    fromAddress: 'a@b.dev',
    subject: 's',
    text: 't',
    status: 'completed',
  });
  recipients = [
    { id: uuidv7(), address: 'one@example.com' },
    { id: uuidv7(), address: 'two@example.com' },
  ];
  await t.db.admin.insert(schema.emailRecipients).values(
    recipients.map((r) => ({
      ...r,
      organizationId: orgId,
      messageId,
      type: 'to',
      state: 'sent',
      providerMessageId: PROVIDER_ID,
    })),
  );
});
afterAll(async () => {
  await t?.close();
});

const post = (
  body: object | string,
  opts: { id?: string; ts?: number; sig?: string; secret?: string } = {},
) => {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const id = opts.id ?? `msg_${uuidv7()}`;
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  return t.app.inject({
    method: 'POST',
    url: '/webhooks/resend',
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': String(ts),
      'svix-signature': opts.sig ?? signSvix(opts.secret ?? SECRET, id, ts, raw),
    },
    payload: raw,
  });
};
const evt = (type: string, to: string, extra: object = {}) => ({
  type,
  created_at: new Date().toISOString(),
  data: { email_id: PROVIDER_ID, to: [to], ...extra },
});
const stateOf = async (id: string) =>
  (
    await t.db.admin.select().from(schema.emailRecipients).where(eq(schema.emailRecipients.id, id))
  )[0]!.state;

describe('Resend inbound webhook', () => {
  it('accepts a correctly signed delivered event and updates only the addressed recipient', async () => {
    const r = await post(evt('email.delivered', 'one@example.com'));
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ received: true, applied: 1 });
    expect(await stateOf(recipients[0]!.id)).toBe('delivered');
    expect(await stateOf(recipients[1]!.id)).toBe('sent');
  });

  it('rejects forged signatures, wrong secrets, tampered bodies and missing headers', async () => {
    const body = evt('email.bounced', 'two@example.com', { bounce: { type: 'Permanent' } });
    expect(
      (
        await post(body, {
          secret: `whsec_${Buffer.from('another-key-another-key-another!').toString('base64')}`,
        })
      ).statusCode,
    ).toBe(401);
    expect((await post(body, { sig: 'v1,AAAA' })).statusCode).toBe(401);
    const id = 'msg_tamper';
    const ts = Math.floor(Date.now() / 1000);
    const sig = signSvix(SECRET, id, ts, JSON.stringify(body));
    const tampered = JSON.stringify({ ...body, data: { ...body.data, to: ['one@example.com'] } });
    expect((await post(tampered, { id, ts, sig })).statusCode).toBe(401);
    const noHeaders = await t.app.inject({
      method: 'POST',
      url: '/webhooks/resend',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });
    expect(noHeaders.statusCode).toBe(401);
    expect(await stateOf(recipients[1]!.id)).toBe('sent');
    expect((await t.db.admin.select().from(schema.suppressions)).length).toBe(0);
  });

  it('rejects stale and future timestamps even with a valid signature', async () => {
    const body = evt('email.complained', 'two@example.com');
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect((await post(body, { ts: old })).statusCode).toBe(401);
    expect((await post(body, { ts: Math.floor(Date.now() / 1000) + 3600 })).statusCode).toBe(401);
    expect(await stateOf(recipients[1]!.id)).toBe('sent');
  });

  it('is idempotent: a replayed delivery id is applied once', async () => {
    const body = evt('email.bounced', 'two@example.com', {
      bounce: { type: 'Permanent', message: 'no such user' },
    });
    const opts = { id: 'msg_replay_1' };
    const first = await post(body, opts);
    const second = await post(body, opts);
    expect(first.json().applied).toBe(1);
    expect(second.statusCode).toBe(200);
    expect(second.json().applied).toBe(0);
    expect(await stateOf(recipients[1]!.id)).toBe('bounced');
    const events = await t.db.admin
      .select()
      .from(schema.emailEvents)
      .where(eq(schema.emailEvents.recipientId, recipients[1]!.id));
    expect(events.filter((e) => e.type === 'bounced')).toHaveLength(1);
  });

  it('a permanent bounce suppresses the address for the organization', async () => {
    const sup = await t.db.admin
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, orgId));
    expect(sup.map((s) => [s.address, s.reason])).toEqual([['two@example.com', 'hard_bounce']]);
  });

  it('returns 404 for an unknown provider id so the provider retries, and ignores event types we do not track', async () => {
    const unknown = await post({
      type: 'email.delivered',
      data: { email_id: 'nope', to: ['x@example.com'] },
    });
    expect(unknown.statusCode).toBe(404);
    const opened = await post(evt('email.opened', 'one@example.com'));
    expect(opened.statusCode).toBe(200);
    expect(opened.json().ignored).toBe('email.opened');
    expect((await post('not json at all')).statusCode).toBeLessThan(500);
  });

  it('is disabled (404) when no secret is configured', async () => {
    const off = await createTestApp();
    try {
      const r = await off.app.inject({
        method: 'POST',
        url: '/webhooks/resend',
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      });
      expect(r.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });

  it('svix verify supports rotated secrets (multiple signatures in the header)', () => {
    const raw = Buffer.from('{"a":1}');
    const ts = Math.floor(Date.now() / 1000);
    const good = signSvix(SECRET, 'm1', ts, '{"a":1}');
    expect(
      verifySvix(SECRET, { id: 'm1', timestamp: String(ts), signature: `v1,AAAA ${good}` }, raw),
    ).toBe(true);
    expect(verifySvix(SECRET, { id: 'm1', timestamp: String(ts), signature: 'v2,AAAA' }, raw)).toBe(
      false,
    );
    expect(verifySvix(SECRET, { id: 'm1', timestamp: 'abc', signature: good }, raw)).toBe(false);
  });
});
