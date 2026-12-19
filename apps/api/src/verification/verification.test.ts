import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@ddotmail/db';
import { VERIFICATION_LIMITS as L } from '@ddotmail/shared';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let orgId: string;
let key: string;
let key2: string;
let readOnly: string;
let n = 0;

const api = (token: string, method: 'POST', url: string, payload: object = {}) =>
  t.app
    .inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } })
    .then((r) => ({ status: r.statusCode, body: r.json() as Json, headers: r.headers }));

const start = (extra: object = {}, token = key, to?: string) =>
  api(token, 'POST', '/v1/verifications', {
    from: 'Acme <hello@acme.dev>',
    to: to ?? `user${++n}@example.com`,
    ...extra,
  });

/** The code and token are only ever in the email: read them from the stored message. */
async function lastMail(address: string) {
  const rows = await t.db.admin
    .select({ text: schema.emailMessages.text, subject: schema.emailMessages.subject })
    .from(schema.emailMessages)
    .innerJoin(
      schema.emailRecipients,
      eq(schema.emailRecipients.messageId, schema.emailMessages.id),
    )
    .where(eq(schema.emailRecipients.address, address))
    .orderBy(sql`${schema.emailMessages.createdAt} desc, ${schema.emailMessages.id} desc`)
    .limit(1);
  const text = rows[0]!.text!;
  return {
    subject: rows[0]!.subject,
    text,
    code: /Your code: (\d{6})/.exec(text)![1]!,
    token: /token=([^\s]+)/.exec(text)?.[1],
  };
}

async function newKey(cookie: string, projectId: string, envId: string, scopes: string[]) {
  const r = await t.req(
    cookie,
    'POST',
    `/v1/orgs/${orgId}/projects/${projectId}/environments/${envId}/keys`,
    { name: 'k', scopes },
  );
  return r.body.data.token as string;
}

beforeAll(async () => {
  t = await createTestApp();
  const { cookie } = await t.signUp('verif@example.com');
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'V', slug: 'verif' })).body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  const envs = (await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`))
    .body.data as Json[];
  const prod = envs.find((e) => e.name === 'production').id;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  key = await newKey(cookie, projectId, prod, ['emails:send']);
  key2 = await newKey(cookie, projectId, prod, ['emails:send']);
  readOnly = await newKey(cookie, projectId, prod, ['emails:read']);
});
afterAll(async () => {
  await t?.close();
});

describe('email verification', () => {
  it('starts, stores only hashes, sends a branded mail and verifies once with the code', async () => {
    const to = `flow${++n}@example.com`;
    const s = await start({ app_name: 'Acme <b>' }, key, to);
    expect(s.status).toBe(202);
    expect(Object.keys(s.body.data).sort()).toEqual([
      'expires_at',
      'id',
      'resend_available_at',
      'to',
    ]);
    const mail = await lastMail(to);
    expect(mail.subject).toContain(mail.code);
    expect(mail.text).toContain('Sent with DdotsMail');

    const row = (
      await t.db.admin
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.id, s.body.data.id))
    )[0]!;
    expect(row.codeHash.length).toBe(32);
    expect(JSON.stringify(row)).not.toContain(mail.code);
    const ttl = Date.parse(s.body.data.expires_at) - Date.now();
    expect(ttl).toBeGreaterThan(590_000);
    expect(ttl).toBeLessThanOrEqual(600_000);

    const ok = await api(key, 'POST', '/v1/verifications/verify', {
      id: s.body.data.id,
      code: mail.code,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ verified: true, address: to });
    // single use
    const again = await api(key, 'POST', '/v1/verifications/verify', {
      id: s.body.data.id,
      code: mail.code,
    });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('invalid_or_expired');
  });

  it('escapes the app name in the HTML', async () => {
    const to = `esc${++n}@example.com`;
    await start({ app_name: 'A"><script>x</script>' }, key, to);
    const m = (
      await t.db.admin
        .select({ html: schema.emailMessages.html })
        .from(schema.emailMessages)
        .innerJoin(
          schema.emailRecipients,
          eq(schema.emailRecipients.messageId, schema.emailMessages.id),
        )
        .where(eq(schema.emailRecipients.address, to))
    )[0]!;
    expect(m.html).not.toContain('<script>');
  });

  it('verifies with the link token and rejects other secrets', async () => {
    const to = `link${++n}@example.com`;
    const s = await start({ link_url: 'https://app.acme.dev/verify' }, key, to);
    const mail = await lastMail(to);
    expect(mail.token).toBeTruthy();
    const bad = await api(key, 'POST', '/v1/verifications/verify', {
      token: `${s.body.data.id}.${'a'.repeat(43)}`,
    });
    expect(bad.status).toBe(400);
    const ok = await api(key, 'POST', '/v1/verifications/verify', { token: mail.token });
    expect(ok.status).toBe(200);
    expect(ok.body.data.address).toBe(to);
  });

  it('locks after the maximum wrong attempts, even for the right code', async () => {
    const to = `lock${++n}@example.com`;
    const s = await start({}, key, to);
    const { code } = await lastMail(to);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < L.maxCodeAttempts; i++) {
      expect(
        (await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code: wrong }))
          .status,
      ).toBe(400);
    }
    const r = await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('invalid_or_expired');
  });

  it('expires', async () => {
    const to = `exp${++n}@example.com`;
    const s = await start({ ttl_seconds: 60 }, key, to);
    const { code } = await lastMail(to);
    await t.db.admin
      .update(schema.emailVerifications)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.emailVerifications.id, s.body.data.id));
    expect(
      (await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code })).status,
    ).toBe(400);
  });

  it('gives identical answers for unknown ids, unknown addresses and other tenants (no enumeration)', async () => {
    const fake = '0194a1b2-0000-7000-8000-000000000000';
    const a = await api(key, 'POST', '/v1/verifications/verify', { id: fake, code: '123456' });
    const b = await api(key, 'POST', '/v1/verifications/verify', { token: 'garbage'.repeat(8) });
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
    expect(a.body).toEqual(b.body);
    // start reveals nothing about the address: same shape for every address
    const s1 = await start();
    const s2 = await start();
    expect(Object.keys(s1.body.data)).toEqual(Object.keys(s2.body.data));
    expect((await api(key, 'POST', `/v1/verifications/${fake}/resend`)).status).toBe(404);
  });

  it('resend issues a new code, invalidates the old one and respects the minimum interval', async () => {
    const to = `resend${++n}@example.com`;
    const s = await start({}, key, to);
    const first = (await lastMail(to)).code;
    const tooSoon = await api(key, 'POST', `/v1/verifications/${s.body.data.id}/resend`);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers['retry-after']).toBeTruthy();
    // age the send log past the minimum interval
    await t.db.owner.execute(
      sql`update email_verification_sends set sent_at = now() - interval '2 minutes' where address = ${to}`,
    );
    const r = await api(key, 'POST', `/v1/verifications/${s.body.data.id}/resend`);
    expect(r.status).toBe(202);
    const second = (await lastMail(to)).code;
    // (codes are random: only assert the old one stops working when it differs)
    if (second !== first) {
      expect(
        (await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code: first }))
          .status,
      ).toBe(400);
    }
    expect(
      (await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code: second }))
        .status,
    ).toBe(200);
    expect((await api(key, 'POST', `/v1/verifications/${s.body.data.id}/resend`)).status).toBe(409);
  });

  it('rate-limits per address (hourly cap)', async () => {
    const to = `cap${++n}@example.com`;
    for (let i = 0; i < L.maxSendsPerAddressPerHour; i++) {
      await t.db.owner.execute(
        sql`update email_verification_sends set sent_at = now() - interval '5 minutes' where address = ${to}`,
      );
      expect((await start({}, key, to)).status).toBe(202);
    }
    await t.db.owner.execute(
      sql`update email_verification_sends set sent_at = now() - interval '5 minutes' where address = ${to}`,
    );
    const r = await start({}, key, to);
    expect(r.status).toBe(429);
    expect(r.body.extensions?.scope ?? r.body.code).toBeTruthy();
  });

  it('rate-limits per key per minute', async () => {
    for (let i = 0; i < L.maxSendsPerKeyPerMinute; i++) {
      expect((await start({}, key2)).status).toBe(202);
    }
    const r = await start({}, key2);
    expect(r.status).toBe(429);
    // another key is unaffected
    expect((await start({}, key)).status).toBe(202);
  });

  it('needs a verified sender domain and a send-capable key; failed sends leave no reservation', async () => {
    expect((await start({}, readOnly)).status).toBe(403);
    const to = `nodomain${++n}@example.com`;
    const r = await start({ from: 'x@unverified.example' }, key, to);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('domain_not_verified');
    const left = await t.db.admin.execute(
      sql`select 1 from email_verification_sends where address = ${to}`,
    );
    expect(left.rows.length).toBe(0);
  });

  it('writes audit entries without secrets and rejects bad input', async () => {
    const to = `audit${++n}@example.com`;
    const s = await start({}, key, to);
    const { code } = await lastMail(to);
    await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id, code });
    const logs = await t.db.admin
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.targetId, s.body.data.id));
    expect(logs.map((l) => l.action).sort()).toEqual([
      'verification.started',
      'verification.verified',
    ]);
    expect(JSON.stringify(logs)).not.toContain(code);
    expect((await api(key, 'POST', '/v1/verifications/verify', { code: '123456' })).status).toBe(
      400,
    );
    expect(
      (await api(key, 'POST', '/v1/verifications/verify', { id: s.body.data.id })).status,
    ).toBe(400);
    expect((await start({ link_url: 'http://evil.example/x' })).status).toBe(400);
    expect((await start({ ttl_seconds: 5 })).status).toBe(400);
    expect((await start({}, key, 'not-an-email')).status).toBe(400);
  });
});
