import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let viewer: string;
let orgId: string;
let projectId: string;
let base: string;
let prodToken: string;
let apiToken: string;

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('dom@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'D', slug: 'dom' })).body.data.id;
  projectId = (await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' }))
    .body.data.id;
  base = `/v1/orgs/${orgId}/projects/${projectId}/domains`;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const prod = envs.body.data.find((e: Json) => e.name === 'production').id;
  const keys = `/v1/orgs/${orgId}/projects/${projectId}/environments/${prod}/keys`;
  prodToken = (await t.req(cookie, 'POST', keys, { name: 's', scopes: ['emails:send'] })).body.data
    .token;
  apiToken = (
    await t.req(cookie, 'POST', keys, { name: 'd', scopes: ['domains:read', 'domains:write'] })
  ).body.data.token;
  const v = await t.signUp('dom-viewer@example.com');
  viewer = v.cookie;
  await t.db.admin
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: v.userId, role: 'viewer' });
});
afterAll(async () => {
  await t?.close();
});

const send = (from: string) =>
  t.app.inject({
    method: 'POST',
    url: '/v1/emails',
    headers: { authorization: `Bearer ${prodToken}`, 'content-type': 'application/json' },
    payload: { from, to: ['x@example.com'], subject: 's', text: 't' },
  });
const publish = (records: Json[], omit: string[] = []) => {
  for (const r of records) if (!omit.includes(r.purpose)) t.zone.set(r.host, [r.value]);
};

describe('domains', () => {
  let id: string;
  let records: Json[];

  it('registers a domain and returns the DNS records, never key material', async () => {
    const r = await t.req(cookie, 'POST', base, { name: ' Mail.Acme-Test.COM. ' });
    expect(r.status).toBe(201);
    id = r.body.data.id;
    records = r.body.data.records;
    expect(r.body.data).toMatchObject({ name: 'mail.acme-test.com', status: 'pending' });
    expect(records.map((x) => x.purpose).sort()).toEqual(['dkim', 'dmarc', 'ownership', 'spf']);
    expect(records.find((x) => x.purpose === 'spf').value).toBe(
      'v=spf1 include:spf.ddotsmail.com ~all',
    );
    expect(JSON.stringify(r.body)).not.toMatch(/PRIVATE KEY|dkimPrivate|verificationToken/);
    const [row] = await t.db.admin.select().from(schema.domains).where(eq(schema.domains.id, id));
    expect(row!.dkimPrivateKeyEnc.startsWith('v1.')).toBe(true);
    expect(row!.dkimPrivateKeyEnc).not.toContain('PRIVATE KEY');
  });

  it('rejects invalid names and duplicates, and is permission-gated', async () => {
    for (const name of ['localhost', '1.2.3.4', 'http://a.com', 'a@b.com'])
      expect((await t.req(cookie, 'POST', base, { name })).status).toBe(422);
    expect((await t.req(cookie, 'POST', base, { name: 'mail.acme-test.com' })).status).toBe(409);
    expect((await t.req(viewer, 'POST', base, { name: 'v.example.com' })).status).toBe(403);
    expect((await t.req(viewer, 'GET', base)).status).toBe(200);
  });

  it('cannot send until verified, then can send from the domain and its subdomains only', async () => {
    const before = await send('hi@mail.acme-test.com');
    expect(before.statusCode).toBe(403);
    expect(before.json().code).toBe('domain_not_verified');

    publish(records, ['dkim']);
    const partial = await t.req(cookie, 'POST', `${base}/${id}/verify`);
    expect(partial.body.data.status).toBe('pending');
    expect(partial.body.data.records.find((r: Json) => r.purpose === 'dkim').status).toBe(
      'missing',
    );
    expect((await send('hi@mail.acme-test.com')).statusCode).toBe(403);

    publish(records);
    // rate limit: an immediate second check reuses the last result
    const limited = await t.req(cookie, 'POST', `${base}/${id}/verify`);
    expect(limited.body.data.status).toBe('pending');
    await t.db.admin
      .update(schema.domains)
      .set({ lastCheckedAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.domains.id, id));
    const ok = await t.req(cookie, 'POST', `${base}/${id}/verify`);
    expect(ok.body.data.status).toBe('verified');

    expect((await send('Hi <hi@mail.acme-test.com>')).statusCode).toBe(202);
    expect((await send('hi@news.mail.acme-test.com')).statusCode).toBe(202);
    for (const bad of [
      'hi@acme-test.com',
      'hi@evilmail.acme-test.com.evil.io',
      'hi@xmail.acme-test.com',
      'hi@other.dev',
    ])
      expect((await send(bad)).statusCode).toBe(403);
  });

  it('stops sending when the records disappear', async () => {
    t.zone.clear();
    await t.db.admin
      .update(schema.domains)
      .set({ lastCheckedAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.domains.id, id));
    const r = await t.req(cookie, 'POST', `${base}/${id}/verify`);
    expect(r.body.data.status).toBe('failed');
    expect((await send('hi@mail.acme-test.com')).statusCode).toBe(403);
    const audit = (await t.db.admin.select().from(schema.auditLogs)).map((a) => a.action);
    expect(audit).toEqual(
      expect.arrayContaining(['domain.created', 'domain.verified', 'domain.failed']),
    );
  });

  it('another organization cannot verify a name that is verified elsewhere', async () => {
    publish(records);
    await t.db.admin
      .update(schema.domains)
      .set({ lastCheckedAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.domains.id, id));
    expect((await t.req(cookie, 'POST', `${base}/${id}/verify`)).body.data.status).toBe('verified');

    const other = await t.signUp('dom-other@example.com');
    const o = (await t.req(other.cookie, 'POST', '/v1/orgs', { name: 'O', slug: 'dom-o' })).body
      .data.id;
    const p = (
      await t.req(other.cookie, 'POST', `/v1/orgs/${o}/projects`, { name: 'P', slug: 'p' })
    ).body.data.id;
    const mine = await t.req(other.cookie, 'POST', `/v1/orgs/${o}/projects/${p}/domains`, {
      name: 'mail.acme-test.com',
    });
    expect(mine.status).toBe(201);
    publish(mine.body.data.records); // they copy-published their own records too (same host, last write wins)
    const res = await t.req(
      other.cookie,
      'POST',
      `/v1/orgs/${o}/projects/${p}/domains/${mine.body.data.id}/verify`,
    );
    expect(res.body.data.status).not.toBe('verified');
    const cross = await t.req(other.cookie, 'GET', `${base}/${id}`);
    expect(cross.status).toBe(404);
  });

  it('API keys manage domains of their own project with scopes', async () => {
    const auth = { authorization: `Bearer ${apiToken}` };
    const created = await t.app.inject({
      method: 'POST',
      url: '/v1/domains',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: { name: 'viakey.example.com' },
    });
    expect(created.statusCode).toBe(201);
    const list = await t.app.inject({ method: 'GET', url: '/v1/domains', headers: auth });
    expect(list.json().data.map((d: Json) => d.name)).toContain('viakey.example.com');
    const wrongScope = await t.app.inject({
      method: 'GET',
      url: '/v1/domains',
      headers: { authorization: `Bearer ${prodToken}` },
    });
    expect(wrongScope.statusCode).toBe(403);
    const del = await t.app.inject({
      method: 'DELETE',
      url: `/v1/domains/${created.json().data.id}`,
      headers: auth,
    });
    expect(del.statusCode).toBe(200);
    expect(
      (
        await t.app.inject({
          method: 'GET',
          url: `/v1/domains/${created.json().data.id}`,
          headers: auth,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('sandbox environments are not gated', async () => {
    const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
    const dev = envs.body.data.find((e: Json) => e.name === 'development').id;
    const tok = (
      await t.req(
        cookie,
        'POST',
        `/v1/orgs/${orgId}/projects/${projectId}/environments/${dev}/keys`,
        { name: 'dev', scopes: ['emails:send'] },
      )
    ).body.data.token;
    const r = await t.app.inject({
      method: 'POST',
      url: '/v1/emails',
      headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
      payload: { from: 'x@unverified.example', to: ['a@example.com'], subject: 's', text: 't' },
    });
    expect(r.statusCode).toBe(202);
  });
});
