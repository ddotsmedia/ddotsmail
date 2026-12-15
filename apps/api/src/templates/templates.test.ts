import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let viewer: string;
let orgId: string;
let projectId: string;
let base: string;
let sendToken: string;
let apiToken: string;

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('tpl@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'T', slug: 'tpl' })).body.data.id;
  projectId = (await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' }))
    .body.data.id;
  base = `/v1/orgs/${orgId}/projects/${projectId}/templates`;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const prod = envs.body.data.find((e: Json) => e.name === 'production').id;
  const keys = `/v1/orgs/${orgId}/projects/${projectId}/environments/${prod}/keys`;
  sendToken = (
    await t.req(cookie, 'POST', keys, { name: 's', scopes: ['emails:send', 'emails:read'] })
  ).body.data.token;
  apiToken = (
    await t.req(cookie, 'POST', keys, { name: 't', scopes: ['templates:read', 'templates:write'] })
  ).body.data.token;
  const v = await t.signUp('tpl-viewer@example.com');
  viewer = v.cookie;
  await t.db.admin
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: v.userId, role: 'viewer' });
});
afterAll(async () => {
  await t?.close();
});

const send = (payload: object, token = sendToken) =>
  t.app.inject({
    method: 'POST',
    url: '/v1/emails',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    payload,
  });
const welcome = {
  name: 'welcome',
  subject: 'Welcome {{name}}',
  html: '<h1>Hi {{name}}</h1><p>Plan: {{plan}}</p>',
  text: 'Hi {{name}}, plan {{plan}}',
  variables: {
    name: { type: 'string', required: true },
    plan: { type: 'string', default: 'free' },
  },
};

describe('templates', () => {
  let id: string;

  it('creates a template with version 1, unpublished', async () => {
    const r = await t.req(cookie, 'POST', base, welcome);
    expect(r.status).toBe(201);
    id = r.body.data.id;
    expect(r.body.data.publishedVersion).toBeNull();
    expect((await t.req(cookie, 'POST', base, welcome)).status).toBe(409);
  });

  it('rejects unsafe or inconsistent sources at authoring time', async () => {
    const bad = (over: object) =>
      t.req(cookie, 'POST', base, { ...welcome, name: 'x' + Math.random(), ...over });
    expect((await bad({ html: '{{{name}}}' })).status).toBe(422);
    expect((await bad({ html: '{{#each x}}{{/each}}' })).status).toBe(422);
    expect((await bad({ subject: '{{undeclared}}' })).status).toBe(422);
    expect((await bad({ html: undefined, text: undefined })).status).toBe(422);
    expect((await bad({ variables: { 'bad name': {} } })).status).toBe(400);
  });

  it('cannot send until a version is published; unknown template is 404', async () => {
    const r = await send({
      from: 'a@acme.dev',
      to: ['x@example.com'],
      template: { id, variables: { name: 'Ann' } },
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('template_not_published');
    const missing = await send({
      from: 'a@acme.dev',
      to: ['x@example.com'],
      template: { id: '01a278ce-a702-793e-b613-cce1688a4033', variables: {} },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('publishes, renders a preview and sends with escaped variables', async () => {
    expect((await t.req(cookie, 'POST', `${base}/${id}/versions/1/publish`)).status).toBe(200);
    const preview = await t.req(cookie, 'POST', `${base}/${id}/versions/1/render`, {
      variables: { name: '<script>x</script>' },
    });
    expect(preview.body.data.html).toBe(
      '<h1>Hi &#60;script&#62;x&#60;/script&#62;</h1><p>Plan: free</p>',
    );
    expect(preview.body.data.subject).toBe('Welcome <script>x</script>');

    const r = await send({
      from: 'a@acme.dev',
      to: ['x@example.com'],
      template: { id, variables: { name: 'Ann <b>', plan: 'pro' } },
    });
    expect(r.statusCode).toBe(202);
    const [msg] = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, r.json().data.id));
    expect(msg!.subject).toBe('Welcome Ann <b>');
    expect(msg!.html).toBe('<h1>Hi Ann &#60;b&#62;</h1><p>Plan: pro</p>');
    expect(msg!.templateVersionId).toBeTruthy();
  });

  it('validates variables at send time', async () => {
    const from = 'a@acme.dev';
    const to = ['x@example.com'];
    expect((await send({ from, to, template: { id, variables: {} } })).statusCode).toBe(422);
    expect(
      (await send({ from, to, template: { id, variables: { name: 'a', nope: 'x' } } })).statusCode,
    ).toBe(422);
    expect((await send({ from, to, template: { id, variables: { name: 5 } } })).statusCode).toBe(
      422,
    );
    expect(
      (await send({ from, to, html: '<p>x</p>', template: { id, variables: { name: 'a' } } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send({ from, to, template: { id, variables: { name: 'a\r\nBcc: evil@x.com' } } }))
        .statusCode,
    ).toBe(202);
  });

  it('versions are immutable; a new version only goes live when published', async () => {
    const v2 = await t.req(cookie, 'POST', `${base}/${id}/versions`, {
      subject: 'V2 {{name}}',
      text: 'v2 {{name}}',
      variables: { name: { type: 'string', required: true } },
    });
    expect(v2.body.data.version).toBe(2);
    const one = await t.req(cookie, 'GET', `${base}/${id}/versions/1`);
    expect(one.body.data.subject).toBe('Welcome {{name}}');
    const r1 = await send({
      from: 'a@acme.dev',
      to: ['x@example.com'],
      template: { id, variables: { name: 'A' } },
    });
    const [m1] = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, r1.json().data.id));
    expect(m1!.subject).toBe('Welcome A');
    await t.req(cookie, 'POST', `${base}/${id}/versions/2/publish`);
    const r2 = await send({
      from: 'a@acme.dev',
      to: ['x@example.com'],
      template: { id, variables: { name: 'A' } },
    });
    const [m2] = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, r2.json().data.id));
    expect(m2!.subject).toBe('V2 A');
    await expect(
      t.db.admin
        .update(schema.templateVersions)
        .set({ subject: 'tampered' })
        .where(eq(schema.templateVersions.version, 1)),
    ).rejects.toThrow();
    expect((await t.req(cookie, 'POST', `${base}/${id}/versions/99/publish`)).status).toBe(404);
    expect((await t.req(cookie, 'GET', `${base}/${id}/versions/abc`)).status).toBe(404);
  });

  it('is permission-gated and project-scoped', async () => {
    expect((await t.req(viewer, 'POST', base, { ...welcome, name: 'v' })).status).toBe(403);
    expect((await t.req(viewer, 'GET', base)).status).toBe(200);
    const p2 = (
      await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P2', slug: 'p2' })
    ).body.data.id;
    expect(
      (await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${p2}/templates/${id}`)).status,
    ).toBe(404);
  });

  it('API keys manage templates of their own project with scopes', async () => {
    const auth = { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' };
    const c = await t.app.inject({
      method: 'POST',
      url: '/v1/templates',
      headers: auth,
      payload: { ...welcome, name: 'via-key' },
    });
    expect(c.statusCode).toBe(201);
    const wrong = await t.app.inject({
      method: 'GET',
      url: '/v1/templates',
      headers: { authorization: `Bearer ${sendToken}` },
    });
    expect(wrong.statusCode).toBe(403);
    expect(
      (
        await t.app.inject({
          method: 'DELETE',
          url: `/v1/templates/${c.json().data.id}`,
          headers: { authorization: `Bearer ${apiToken}` },
        })
      ).statusCode,
    ).toBe(200);
  });
});
