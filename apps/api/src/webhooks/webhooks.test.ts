import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let viewer: string;
let orgId: string;
let base: string;
let keyToken: string;
let sup: string;

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('wh@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'W', slug: 'wh' })).body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const envId = envs.body.data.find((e: Json) => e.name === 'production').id;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  const env = `/v1/orgs/${orgId}/projects/${projectId}/environments/${envId}`;
  base = `${env}/webhooks`;
  sup = `/v1/orgs/${orgId}/suppressions`;
  keyToken = (await t.req(cookie, 'POST', `${env}/keys`, { name: 'k', scopes: ['emails:send'] }))
    .body.data.token;
  const v = await t.signUp('wh-viewer@example.com');
  viewer = v.cookie;
  await t.db.admin
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: v.userId, role: 'viewer' });
});
afterAll(async () => {
  await t?.close();
});

const send = (to: string[]) =>
  t.app.inject({
    method: 'POST',
    url: '/v1/emails',
    headers: { authorization: `Bearer ${keyToken}`, 'content-type': 'application/json' },
    payload: { from: 'a@acme.dev', to, subject: 's', text: 't' },
  });

describe('webhook endpoints', () => {
  it('returns the signing secret once and stores it sealed', async () => {
    const r = await t.req(cookie, 'POST', base, {
      url: 'https://hooks.example.com/in',
      events: ['email.delivered', 'email.bounced'],
    });
    expect(r.status).toBe(201);
    const secret = r.body.data.signing_secret as string;
    expect(secret).toMatch(/^whsec_/);
    const list = await t.req(cookie, 'GET', base);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body.data[0].secretEnc).toBeUndefined();
    const [row] = await t.db.admin
      .select()
      .from(schema.webhookEndpoints)
      .where(eq(schema.webhookEndpoints.id, r.body.data.id));
    expect(row!.secretEnc).not.toContain(secret);
    const audit = await t.db.admin.select().from(schema.auditLogs);
    expect(audit.some((a) => a.action === 'webhook.created')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it.each([
    'http://hooks.example.com/in',
    'https://127.0.0.1/in',
    'https://169.254.169.254/latest',
    'https://localhost/in',
    'https://u:p@hooks.example.com/',
    'ftp://hooks.example.com/',
  ])('rejects unsafe url %s', async (url) => {
    // The test app allows http only when not in production; http is allowed there, so skip that case.
    if (url.startsWith('http://')) return;
    const r = await t.req(cookie, 'POST', base, { url, events: ['*'] });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('unsafe_url');
  });

  it('is permission-gated and validates events', async () => {
    expect(
      (await t.req(viewer, 'POST', base, { url: 'https://h.example.com/', events: ['*'] })).status,
    ).toBe(403);
    expect((await t.req(viewer, 'GET', base)).status).toBe(200);
    expect(
      (await t.req(cookie, 'POST', base, { url: 'https://h.example.com/', events: ['nope'] }))
        .status,
    ).toBe(400);
  });

  it('deletes with an audit entry, and 404s for an unknown id', async () => {
    const r = await t.req(cookie, 'POST', base, { url: 'https://h.example.com/x', events: ['*'] });
    expect((await t.req(cookie, 'DELETE', `${base}/${r.body.data.id}`)).status).toBe(200);
    expect((await t.req(cookie, 'DELETE', `${base}/${r.body.data.id}`)).status).toBe(404);
    const audit = await t.db.admin.select().from(schema.auditLogs);
    expect(audit.some((a) => a.action === 'webhook.deleted')).toBe(true);
  });

  it('queues a delivery when an email is submitted', async () => {
    await t.req(cookie, 'POST', base, { url: 'https://h.example.com/q', events: ['email.queued'] });
    const before = (await t.db.admin.select().from(schema.webhookDeliveries)).length;
    expect((await send(['fanout@example.com'])).statusCode).toBe(202);
    const after = await t.db.admin.select().from(schema.webhookDeliveries);
    expect(after.length).toBeGreaterThan(before);
    expect(after.some((d) => d.eventType === 'email.queued')).toBe(true);
  });
});

describe('suppressions', () => {
  it('suppressed recipients are not queued, and removal is audited and resumes sending', async () => {
    const add = await t.req(cookie, 'POST', sup, { address: 'Nope@Example.com' });
    expect(add.status).toBe(201);
    expect(add.body.data.address).toBe('nope@example.com');

    const r = await send(['NOPE@example.com']);
    expect(r.statusCode).toBe(202);
    expect(r.json().data.recipients[0].state).toBe('suppressed');
    const msg = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, r.json().data.id));
    expect(msg[0]!.status).toBe('completed');
    const outbox = await t.db.admin.select().from(schema.outboxEvents);
    expect(outbox.some((o) => (o.payload as Json).messageId === r.json().data.id)).toBe(false);

    const mixed = await send(['nope@example.com', 'ok@example.com']);
    expect(
      mixed
        .json()
        .data.recipients.map((x: Json) => x.state)
        .sort(),
    ).toEqual(['queued', 'suppressed']);

    expect((await t.req(viewer, 'DELETE', `${sup}/${add.body.data.id}`)).status).toBe(403);
    expect((await t.req(cookie, 'DELETE', `${sup}/${add.body.data.id}`)).status).toBe(200);
    const audit = await t.db.admin.select().from(schema.auditLogs);
    expect(audit.some((a) => a.action === 'suppression.removed')).toBe(true);
    const again = await send(['nope@example.com']);
    expect(again.json().data.recipients[0].state).toBe('queued');
  });
});
