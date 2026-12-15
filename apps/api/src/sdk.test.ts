import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DdotMail, DdotMailError, type FetchFn } from '@ddotmail/node';
import { createTestApp, type Json, type TestApp } from './test-app.js';

let t: TestApp;
let sdk: DdotMail;

/** Routes the SDK's HTTP calls straight into the running Nest app (no socket needed). */
const viaInject =
  (app: TestApp['app']): FetchFn =>
  async (url, init) => {
    const u = new URL(url);
    const res = await app.inject({
      method: init.method as 'GET',
      url: u.pathname + u.search,
      headers: init.headers,
      payload: init.body,
    });
    return {
      status: res.statusCode,
      headers: { get: (n) => (res.headers[n.toLowerCase()] as string | undefined) ?? null },
      text: async () => res.body,
    };
  };

beforeAll(async () => {
  t = await createTestApp();
  const { cookie } = await t.signUp('sdk@example.com');
  const orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'S', slug: 'sdk' })).body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const prod = envs.body.data.find((e: Json) => e.name === 'production').id;
  const token = (
    await t.req(
      cookie,
      'POST',
      `/v1/orgs/${orgId}/projects/${projectId}/environments/${prod}/keys`,
      {
        name: 'sdk',
        scopes: [
          'emails:send',
          'emails:read',
          'templates:read',
          'templates:write',
          'domains:read',
          'domains:write',
        ],
      },
    )
  ).body.data.token;
  sdk = new DdotMail(token, { baseUrl: 'http://api.test', fetch: viaInject(t.app), maxRetries: 0 });
});
afterAll(async () => {
  await t?.close();
});

describe('node SDK against the real API', () => {
  it('sends, reads back, lists and reads events', async () => {
    const sent = await sdk.emails.send({
      from: 'Acme <hi@acme.dev>',
      to: ['a@example.com'],
      subject: 'Hi',
      text: 'yo',
    });
    expect(sent.status).toBe('accepted');
    expect(sent.recipients).toHaveLength(1);
    const got = await sdk.emails.get(sent.id);
    expect(got.id).toBe(sent.id);
    const page = await sdk.emails.list({ limit: 5 });
    expect(page.data.map((m) => m.id)).toContain(sent.id);
    const ev = await sdk.emails.events(sent.id);
    expect(Array.isArray(ev.data)).toBe(true);
  });

  it('the same idempotency key returns the same message', async () => {
    const input = { from: 'hi@acme.dev', to: ['b@example.com'], subject: 'Once', text: 'x' };
    const a = await sdk.emails.send(input, { idempotencyKey: 'sdk-key-1' });
    const b = await sdk.emails.send(input, { idempotencyKey: 'sdk-key-1' });
    expect(b.id).toBe(a.id);
  });

  it('maps API errors to DdotMailError with the problem code', async () => {
    const e = await sdk.emails
      .send({ from: 'hi@unverified.dev', to: ['c@example.com'], subject: 's', text: 't' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DdotMailError);
    expect((e as DdotMailError).status).toBeGreaterThanOrEqual(400);
    expect((e as DdotMailError).code).toBeTruthy();
    await expect(sdk.emails.get('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('manages templates and domains', async () => {
    const tpl = await sdk.templates.create({
      name: 'welcome',
      subject: 'Hi {{name}}',
      html: '<p>{{name}}</p>',
      variables: { name: { type: 'string', required: true } },
    });
    const id = String(tpl.id);
    expect((await sdk.templates.list()).data.length).toBeGreaterThan(0);
    const rendered = await sdk.templates.render(id, 1, { name: 'Ann' });
    expect(JSON.stringify(rendered)).toContain('Ann');
    expect((await sdk.domains.list()).data.length).toBeGreaterThan(0);
    expect((await sdk.whoami()).scopes).toBeTruthy();
  });
});
