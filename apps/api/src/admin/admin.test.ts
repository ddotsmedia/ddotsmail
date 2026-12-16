import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, withTenant } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let admin: string;
let adminId: string;
let cust: { userId: string; cookie: string };
let orgId: string;
let projectId: string;
let keyId: string;
let token: string;

const ORIGIN = 'http://localhost:4501';
const send = (to: string) =>
  t.app.inject({
    method: 'POST',
    url: '/v1/emails',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    payload: { from: 'a@acme.dev', to: [to], subject: 'Hello', text: 't' },
  });
const signIn = (email: string) =>
  t.app.inject({
    method: 'POST',
    url: '/auth/sign-in/email',
    payload: { email, password: 'correct horse battery staple' },
    headers: { origin: ORIGIN },
  });

beforeAll(async () => {
  t = await createTestApp({ platformAdminEmails: ['Boot@Example.com'] });
  ({ cookie: admin, userId: adminId } = await t.signUp('boot@example.com'));
  cust = await t.signUp('cust@example.com');
  orgId = (await t.req(cust.cookie, 'POST', '/v1/orgs', { name: 'Customer', slug: 'cust' })).body
    .data.id;
  projectId = (
    await t.req(cust.cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  const envs = await t.req(
    cust.cookie,
    'GET',
    `/v1/orgs/${orgId}/projects/${projectId}/environments`,
  );
  const prod = envs.body.data.find((e: Json) => e.name === 'production').id;
  const key = await t.req(
    cust.cookie,
    'POST',
    `/v1/orgs/${orgId}/projects/${projectId}/environments/${prod}/keys`,
    { name: 'k', scopes: ['emails:send', 'emails:read'] },
  );
  token = key.body.data.token;
  keyId = key.body.data.id;
  expect((await send('first@example.com')).statusCode).toBeLessThan(300);
});
afterAll(async () => {
  await t?.close();
});

describe('platform admin access', () => {
  it('a bootstrap admin without 2FA is told to enrol', async () => {
    const r = await t.req(admin, 'GET', '/v1/admin/me');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('admin_2fa_required');
  });

  it('/v1/me/admin tells the user their own standing', async () => {
    expect((await t.req(cust.cookie, 'GET', '/v1/me/admin')).body.data).toEqual({
      platformAdmin: false,
    });
    expect((await t.req(admin, 'GET', '/v1/me/admin')).body.data).toEqual({
      platformAdmin: true,
      twoFactorEnabled: false,
      twoFactorRequired: true,
      ready: false,
    });
    expect((await t.req(undefined, 'GET', '/v1/me/admin')).status).toBe(401);
  });

  it('with 2FA the bootstrap admin gets in', async () => {
    await t.db.admin
      .update(schema.users)
      .set({ twoFactorEnabled: true })
      .where(eq(schema.users.id, adminId));
    const r = await t.req(admin, 'GET', '/v1/admin/me');
    expect(r.status).toBe(200);
    expect(r.body.data.email).toBe('boot@example.com');
  });

  it('customers cannot make themselves admin (DB trigger)', async () => {
    await expect(
      t.db.app
        .update(schema.users)
        .set({ isPlatformAdmin: true })
        .where(eq(schema.users.id, cust.userId)),
    ).rejects.toThrow();
    expect((await t.req(cust.cookie, 'GET', '/v1/admin/me')).status).toBe(404);
  });

  it('tenants cannot change limits or deletion on their own org (DB trigger)', async () => {
    await expect(
      withTenant(t.db.app, { orgId, userId: cust.userId }, (tx) =>
        tx
          .update(schema.organizations)
          .set({ limitOverrides: { daily_emails: null } })
          .where(eq(schema.organizations.id, orgId)),
      ),
    ).rejects.toThrow();
  });

  it('without the admin database the panel answers 503', async () => {
    const t2 = await createTestApp({ adminDb: null, adminRequire2fa: false });
    try {
      const u = await t2.signUp('x@example.com');
      await t2.db.admin
        .update(schema.users)
        .set({ isPlatformAdmin: true })
        .where(eq(schema.users.id, u.userId));
      expect((await t2.req(u.cookie, 'GET', '/v1/admin/me')).status).toBe(503);
    } finally {
      await t2.close();
    }
  });
});

describe('organizations', () => {
  it('lists and searches by name, slug or member email', async () => {
    const r = await t.req(admin, 'GET', '/v1/admin/orgs?q=cust%40example');
    expect(r.status).toBe(200);
    expect(r.body.data.map((o: Json) => o.id)).toEqual([orgId]);
    expect(r.body.data[0]).toMatchObject({ owner: 'cust@example.com', members: 1 });
    expect((await t.req(admin, 'GET', '/v1/admin/orgs?q=nomatch')).body.data).toEqual([]);
  });

  it('shows plan, usage, members and domains', async () => {
    const r = await t.req(admin, 'GET', `/v1/admin/orgs/${orgId}`);
    expect(r.status).toBe(200);
    expect(r.body.data.plan).toMatchObject({ code: 'free', usedToday: 1, dailyEmails: 100 });
    expect(r.body.data.members[0].email).toBe('cust@example.com');
    expect(r.body.data.domains[0].name).toBe('acme.dev');
  });

  it('suspend blocks sending, unsuspend restores it; both are audited', async () => {
    const s = await t.req(admin, 'POST', `/v1/admin/orgs/${orgId}/suspend`, {
      reason: 'spam report',
    });
    expect(s.status).toBe(200);
    expect((await send('blocked@example.com')).statusCode).toBe(403);
    expect((await t.req(admin, 'POST', `/v1/admin/orgs/${orgId}/unsuspend`)).status).toBe(200);
    expect((await send('ok@example.com')).statusCode).toBeLessThan(300);
    const log = await t.req(admin, 'GET', `/v1/admin/audit-log?org=${orgId}&action=admin.`);
    expect(log.body.data.map((l: Json) => l.action)).toEqual(
      expect.arrayContaining(['admin.organization.suspended', 'admin.organization.unsuspended']),
    );
    expect(log.body.data[0]).toMatchObject({ actorType: 'admin', actorEmail: 'boot@example.com' });
    // The customer sees platform actions in their own audit log.
    const own = await t.req(cust.cookie, 'GET', `/v1/orgs/${orgId}/audit-logs`);
    expect(JSON.stringify(own.body)).toContain('admin.organization.suspended');
  });

  it('limit overrides lift warm-up caps and set the plan', async () => {
    const bad = await t.req(admin, 'PATCH', `/v1/admin/orgs/${orgId}/limits`, {
      plan_code: 'nope',
    });
    expect(bad.status).toBe(400);
    const r = await t.req(admin, 'PATCH', `/v1/admin/orgs/${orgId}/limits`, {
      warmup_exempt: true,
      plan_code: 'pro',
      daily_emails: 'unlimited',
      monthly_emails: 123456,
    });
    expect(r.status).toBe(200);
    const plan = await t.req(cust.cookie, 'GET', `/v1/orgs/${orgId}/plan`);
    expect(plan.body.data).toMatchObject({
      plan: { code: 'pro', source: 'override' },
      included_emails: 123456,
      daily_emails: null,
    });
    await t.req(admin, 'PATCH', `/v1/admin/orgs/${orgId}/limits`, {
      plan_code: null,
      daily_emails: 'plan',
      monthly_emails: 'plan',
    });
    const back = await t.req(cust.cookie, 'GET', `/v1/orgs/${orgId}/plan`);
    expect(back.body.data).toMatchObject({ plan: { code: 'free' }, daily_emails: 100 });
  });

  it('delete needs the slug, revokes keys, hides the org; restore brings it back suspended', async () => {
    const other = await t.signUp('gone@example.com');
    const id = (await t.req(other.cookie, 'POST', '/v1/orgs', { name: 'Gone', slug: 'gone' })).body
      .data.id;
    expect(
      (await t.req(admin, 'POST', `/v1/admin/orgs/${id}/delete`, { confirm: 'wrong' })).status,
    ).toBe(400);
    const d = await t.req(admin, 'POST', `/v1/admin/orgs/${id}/delete`, { confirm: 'gone' });
    expect(d.status).toBe(200);
    expect((await t.req(other.cookie, 'GET', `/v1/orgs/${id}/projects`)).status).toBe(404);
    const r = await t.req(admin, 'POST', `/v1/admin/orgs/${id}/restore`);
    expect(r.body.data.status).toBe('suspended');
    expect((await t.req(other.cookie, 'GET', `/v1/orgs/${id}/projects`)).status).toBe(200);
  });
});

describe('users', () => {
  it('disable signs the user out and blocks sign-in; enable lets them back', async () => {
    const u = await t.signUp('dis@example.com');
    expect((await t.req(admin, 'GET', '/v1/admin/users?q=dis%40')).body.data).toHaveLength(1);
    expect(
      (await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/disable`, { reason: 'abuse' }))
        .status,
    ).toBe(200);
    expect((await t.req(u.cookie, 'GET', '/v1/orgs')).status).toBe(401);
    expect((await signIn('dis@example.com')).statusCode).toBe(403);
    await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/enable`);
    expect((await signIn('dis@example.com')).statusCode).toBe(200);
  });

  it('admins cannot disable or demote themselves', async () => {
    expect(
      (await t.req(admin, 'POST', `/v1/admin/users/${adminId}/disable`, { reason: 'oops' })).status,
    ).toBe(400);
    expect(
      (await t.req(admin, 'POST', `/v1/admin/users/${adminId}/platform-admin`, { grant: false }))
        .status,
    ).toBe(400);
  });

  it('grant platform admin by flag', async () => {
    const u = await t.signUp('ops@example.com');
    await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/platform-admin`, { grant: true });
    // still needs 2FA
    expect((await t.req(u.cookie, 'GET', '/v1/admin/me')).status).toBe(403);
    await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/platform-admin`, { grant: false });
    expect((await t.req(u.cookie, 'GET', '/v1/admin/me')).status).toBe(404);
  });

  it('mark email verified needs a reason, is audited and lets the user sign in', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/auth/sign-up/email',
      payload: { email: 'nomail@example.com', password: 'correct horse battery staple', name: 'n' },
      headers: { origin: ORIGIN },
    });
    expect(r.statusCode).toBeLessThan(300);
    expect((await signIn('nomail@example.com')).statusCode).toBe(403);
    const list = (await t.req(admin, 'GET', '/v1/admin/users?q=nomail%40')).body.data as {
      id: string;
    }[];
    const id = list[0]!.id;
    expect((await t.req(admin, 'POST', `/v1/admin/users/${id}/verify-email`, {})).status).toBe(400);
    expect(
      (
        await t.req(admin, 'POST', `/v1/admin/users/${id}/verify-email`, {
          reason: 'no mailbox yet',
        })
      ).status,
    ).toBe(200);
    expect((await signIn('nomail@example.com')).statusCode).toBe(200);
    const log = (await t.req(admin, 'GET', '/v1/admin/audit-log')).body.data as {
      action: string;
    }[];
    expect(log.some((e) => e.action === 'admin.user.email_verified')).toBe(true);
    expect(
      (await t.req(cust.cookie, 'POST', `/v1/admin/users/${id}/verify-email`, { reason: 'x y z' }))
        .status,
    ).toBe(404);
  });

  it('delete is refused for sole owners and needs the email typed', async () => {
    expect(
      (
        await t.req(admin, 'POST', `/v1/admin/users/${cust.userId}/delete`, {
          confirm: 'cust@example.com',
        })
      ).status,
    ).toBe(409);
    const u = await t.signUp('spam@example.com');
    expect(
      (await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/delete`, { confirm: 'x' })).status,
    ).toBe(400);
    expect(
      (
        await t.req(admin, 'POST', `/v1/admin/users/${u.userId}/delete`, {
          confirm: 'SPAM@example.com',
        })
      ).status,
    ).toBe(200);
    expect((await t.req(admin, 'GET', `/v1/admin/users/${u.userId}`)).status).toBe(404);
  });
});

describe('resources', () => {
  it('lists domains and re-checks one', async () => {
    const list = await t.req(admin, 'GET', `/v1/admin/domains?org=${orgId}`);
    expect(list.body.data[0]).toMatchObject({ name: 'acme.dev', orgName: 'Customer' });
    const r = await t.req(admin, 'POST', `/v1/admin/domains/${list.body.data[0].id}/recheck`);
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveProperty('status');
  });

  it('lists email logs and opens one message', async () => {
    const r = await t.req(admin, 'GET', '/v1/admin/emails?q=first%40example');
    expect(r.body.data).toHaveLength(1);
    const m = await t.req(admin, 'GET', `/v1/admin/emails/${r.body.data[0].id}`);
    expect(m.body.data.recipients[0].address).toBe('first@example.com');
    expect(m.body.data).not.toHaveProperty('html');
  });

  it('revokes an API key', async () => {
    const list = await t.req(admin, 'GET', `/v1/admin/api-keys?org=${orgId}&status=active`);
    expect(list.body.data.map((k: Json) => k.id)).toContain(keyId);
    expect(JSON.stringify(list.body)).not.toContain('keyHash');
    expect((await t.req(admin, 'POST', `/v1/admin/api-keys/${keyId}/revoke`)).status).toBe(200);
    expect((await send('after@example.com')).statusCode).toBe(401);
    expect((await t.req(admin, 'POST', `/v1/admin/api-keys/${keyId}/revoke`)).status).toBe(404);
  });

  it('abuse flags: manual flag, list, resolve', async () => {
    const c = await t.req(admin, 'POST', '/v1/admin/abuse-flags', {
      org_id: orgId,
      note: 'complaint from a recipient',
    });
    expect(c.status).toBe(201);
    const open = await t.req(admin, 'GET', '/v1/admin/abuse-flags');
    expect(open.body.data.map((f: Json) => f.id)).toContain(c.body.data.id);
    const r = await t.req(admin, 'POST', `/v1/admin/abuse-flags/${c.body.data.id}/resolve`, {
      state: 'dismissed',
    });
    expect(r.status).toBe(200);
    expect((await t.req(admin, 'GET', '/v1/admin/abuse-flags')).body.data).toEqual([]);
  });

  it('deliverability, webhooks, stats and queue answer', async () => {
    for (const path of [
      '/v1/admin/deliverability/events?type=bounced',
      '/v1/admin/deliverability/suppressions',
      '/v1/admin/webhooks',
      '/v1/admin/stats',
      '/v1/admin/queue',
    ])
      expect((await t.req(admin, 'GET', path)).status, path).toBe(200);
    const stats = await t.req(admin, 'GET', '/v1/admin/stats');
    expect(stats.body.data.organizations).toBeGreaterThanOrEqual(1);
    expect(stats.body.data.daily).toHaveLength(14);
    expect((await t.req(admin, 'GET', '/v1/admin/deliverability/events?type=nope')).status).toBe(
      400,
    );
  });
});

describe('settings and plans', () => {
  it('closing signup blocks new accounts; reopening allows them', async () => {
    await t.req(admin, 'PATCH', '/v1/admin/settings', { signup_open: false });
    const r = await t.app.inject({
      method: 'POST',
      url: '/auth/sign-up/email',
      payload: { name: 'n', email: 'late@example.com', password: 'correct horse battery staple' },
      headers: { origin: ORIGIN },
    });
    expect(r.statusCode).toBe(403);
    await t.req(admin, 'PATCH', '/v1/admin/settings', { signup_open: true });
    const s = await t.req(admin, 'GET', '/v1/admin/settings');
    expect(s.body.data.signup).toEqual({ envEnabled: true, open: true });
    expect(s.body.data.providers).toEqual([{ name: 'resend', configured: false }]);
  });

  it('announcement is public', async () => {
    await t.req(admin, 'PATCH', '/v1/admin/settings', {
      announcement: { text: 'Maintenance tonight', level: 'warning' },
    });
    const r = await t.req(undefined, 'GET', '/v1/platform/announcement');
    expect(r.body.data).toEqual({ text: 'Maintenance tonight', level: 'warning' });
    await t.req(admin, 'PATCH', '/v1/admin/settings', { announcement: null });
    expect((await t.req(undefined, 'GET', '/v1/platform/announcement')).body.data).toBeNull();
  });

  it('edits plan prices and creates plans', async () => {
    const plans = await t.req(admin, 'GET', '/v1/admin/plans');
    const pro = plans.body.data.find((p: Json) => p.code === 'pro');
    const r = await t.req(admin, 'PATCH', `/v1/admin/plans/${pro.id}`, {
      name: 'Pro',
      monthly_price_minor: 1500,
      daily_emails: 5000,
    });
    expect(r.body.data).toMatchObject({
      name: 'Pro',
      monthlyPriceMinor: 1500,
      limits: { daily_emails: 5000 },
    });
    const free = plans.body.data.find((p: Json) => p.code === 'free');
    expect(
      (await t.req(admin, 'PATCH', `/v1/admin/plans/${free.id}`, { active: false })).status,
    ).toBe(400);
    const c = await t.req(admin, 'POST', '/v1/admin/plans', {
      code: 'enterprise',
      name: 'Enterprise',
      monthly_price_minor: 50000,
      included_emails: 2000000,
      active: false,
    });
    expect(c.status).toBe(201);
    const pub = await t.req(undefined, 'GET', '/v1/platform/plans');
    const codes = pub.body.data.map((p: Json) => p.code);
    expect(codes).toContain('pro');
    expect(codes).not.toContain('enterprise');
  });
});
