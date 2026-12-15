import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rollupRecent } from '@ddotmail/engine';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let orgId: string;
let token: string;

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('usage@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'U', slug: 'usage' })).body.data.id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const prod = envs.body.data.find((e: Json) => e.name === 'production').id;
  token = (
    await t.req(
      cookie,
      'POST',
      `/v1/orgs/${orgId}/projects/${projectId}/environments/${prod}/keys`,
      { name: 'k', scopes: ['emails:send', 'emails:read'] },
    )
  ).body.data.token;
  for (let i = 0; i < 3; i++)
    await t.app.inject({
      method: 'POST',
      url: '/v1/emails',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { from: 'a@acme.dev', to: [`u${i}@example.com`], subject: 's', text: 't' },
    });
  await rollupRecent(t.db.admin);
});
afterAll(async () => {
  await t?.close();
});

describe('usage API', () => {
  it('returns rolled-up usage for the org and for a key, grouped', async () => {
    const org = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/usage`);
    expect(org.status).toBe(200);
    expect(org.body.data).toEqual([{ key: 'queued', quantity: 3 }]);
    const byDay = await t.app.inject({
      method: 'GET',
      url: '/v1/usage?group_by=day',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(byDay.json().data).toEqual([
      { key: new Date().toISOString().slice(0, 10), quantity: 3 },
    ]);
  });

  it('returns the plan, allowance used and sending status', async () => {
    const r = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/plan`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({
      plan: { code: 'free', name: 'Free', source: 'free' },
      included_emails: 3000,
      daily_emails: 100,
      used_this_period: 3,
      used_today: 3,
      suspended: false,
      suspension_reason: null,
    });
    expect(Date.parse(r.body.data.period_end)).toBeGreaterThan(Date.now());
  });

  it('validates the query', async () => {
    for (const q of [
      'from=nope',
      'group_by=project',
      'from=2024-01-01&to=2020-01-01',
      'from=2000-01-01&to=2024-01-01',
    ])
      expect((await t.req(cookie, 'GET', `/v1/orgs/${orgId}/usage?${q}`)).status).toBe(400);
  });

  it('is not readable by outsiders', async () => {
    const other = await t.signUp('usage-other@example.com');
    expect((await t.req(other.cookie, 'GET', `/v1/orgs/${orgId}/usage`)).status).toBe(404);
  });
});
