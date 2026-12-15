import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let base: string;
const msgIds: string[] = [];

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('logs@example.com'));
  const orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'L', slug: 'logs' })).body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const dev = envs.body.data.find((e: Json) => e.name === 'development').id;
  base = `/v1/orgs/${orgId}/projects/${projectId}/environments/${dev}`;
  const token = (
    await t.req(cookie, 'POST', `${base}/keys`, { name: 'k', scopes: ['emails:send'] })
  ).body.data.token;
  for (let i = 0; i < 3; i++) {
    const r = await t.app.inject({
      method: 'POST',
      url: '/v1/emails',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { from: 'a@acme.dev', to: [`u${i}@example.com`], subject: `s${i}`, text: 't' },
    });
    msgIds.push(r.json().data.id);
  }
});
afterAll(async () => {
  await t?.close();
});

describe('message logs', () => {
  it('lists newest first with cursor pagination', async () => {
    const p1 = await t.req(cookie, 'GET', `${base}/messages?limit=2`);
    expect(p1.status).toBe(200);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.next_cursor).toBeTruthy();
    const p2 = await t.req(cookie, 'GET', `${base}/messages?limit=2&cursor=${p1.body.next_cursor}`);
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.next_cursor).toBeNull();
    const ids = [...p1.body.data, ...p2.body.data].map((m: Json) => m.id);
    expect(new Set(ids)).toEqual(new Set(msgIds));
  });

  it('rejects a bad cursor', async () => {
    expect((await t.req(cookie, 'GET', `${base}/messages?cursor=zzz`)).status).toBe(400);
  });

  it('returns the message with a recipient timeline', async () => {
    const r = await t.req(cookie, 'GET', `${base}/messages/${msgIds[0]}`);
    expect(r.status).toBe(200);
    expect(r.body.data.recipients).toHaveLength(1);
    expect(r.body.data.recipients[0].timeline.length).toBeGreaterThan(0);
  });

  it('404s for unknown ids and outsiders', async () => {
    expect(
      (await t.req(cookie, 'GET', `${base}/messages/00000000-0000-4000-8000-000000000000`)).status,
    ).toBe(404);
    const other = await t.signUp('logs-other@example.com');
    expect((await t.req(other.cookie, 'GET', `${base}/messages`)).status).toBe(404);
  });
});
