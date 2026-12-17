import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema, sql, uuidv7, type Db } from '@ddotmail/db';
import { createTestApp, type TestApp } from '../test-app.js';
import { computeServiceHealth } from './service-health.js';

let t: TestApp;
let db: Db; // admin role: what the API and worker use
let owner: Db; // cleanup only (the admin role cannot delete everywhere)
beforeAll(async () => {
  t = await createTestApp();
  db = t.db.admin;
  owner = t.db.owner;
});
afterAll(async () => {
  await t?.close();
});

const state = async (id: string) =>
  (await computeServiceHealth(db)).find((c) => c.id === id)?.state;
const beat = (ageSeconds: number, value: object = { direct: true, providers: ['direct'] }) =>
  db.execute(
    sql`insert into platform_settings (key, value, updated_at)
        values ('worker_heartbeat', ${JSON.stringify(value)}::jsonb, now() - ${ageSeconds} * interval '1 second')
        on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`,
  );

async function recipient(nextAttemptAgoS: number, stateName = 'queued') {
  const org = uuidv7(),
    proj = uuidv7(),
    env = uuidv7(),
    msg = uuidv7();
  await db
    .insert(schema.organizations)
    .values({ id: org, name: 'secret-org', slug: `o-${org.slice(-8)}` });
  await db.insert(schema.projects).values({ id: proj, organizationId: org, name: 'P', slug: 'p' });
  await db
    .insert(schema.environments)
    .values({ id: env, organizationId: org, projectId: proj, name: 'production' });
  await db.insert(schema.emailMessages).values({
    id: msg,
    organizationId: org,
    projectId: proj,
    environmentId: env,
    fromAddress: 'a@b.dev',
    subject: 'top secret subject',
    text: 't',
  });
  await db.insert(schema.emailRecipients).values({
    id: uuidv7(),
    organizationId: org,
    messageId: msg,
    type: 'to',
    address: 'private@example.com',
    state: stateName,
    nextAttemptAt: new Date(Date.now() - nextAttemptAgoS * 1000),
  });
  return { org, proj, env };
}

describe('service health', () => {
  beforeEach(async () => {
    await owner.execute(sql`delete from platform_settings where key = 'worker_heartbeat'`);
    await owner.execute(sql`delete from email_recipients`);
  });

  it('is down for a missing heartbeat and operational for a fresh one', async () => {
    expect(await state('worker')).toBe('down');
    expect(await state('delivery')).toBe('down');
    await beat(2);
    expect(await state('worker')).toBe('operational');
    expect(await state('delivery')).toBe('operational');
    expect(await state('database')).toBe('operational');
  });

  it('degrades then fails as the heartbeat goes stale', async () => {
    await beat(45);
    expect(await state('worker')).toBe('degraded');
    await beat(300);
    expect(await state('worker')).toBe('down');
    expect(await state('delivery')).toBe('down');
  });

  it('reports no delivery path as down even while the worker is alive', async () => {
    await beat(1, { direct: false, providers: [] });
    expect(await state('worker')).toBe('operational');
    expect(await state('delivery')).toBe('down');
  });

  it('judges the queue by the age of the oldest due message', async () => {
    await beat(1);
    expect(await state('queue')).toBe('operational');
    await recipient(30);
    expect(await state('queue')).toBe('operational');
    await owner.execute(sql`delete from email_recipients`);
    await recipient(300);
    expect(await state('queue')).toBe('degraded');
    await owner.execute(sql`delete from email_recipients`);
    await recipient(3600);
    expect(await state('queue')).toBe('down');
  });

  it('degrades webhooks when deliveries are overdue and fails them when very late', async () => {
    await beat(1);
    expect(await state('webhooks')).toBe('operational');
    const { org, env, proj } = await recipient(0);
    const endpoint = uuidv7();
    await db.insert(schema.webhookEndpoints).values({
      id: endpoint,
      organizationId: org,
      projectId: proj,
      environmentId: env,
      url: 'https://hooks.example.com/x',
      secretEnc: 'x',
      events: ['email.sent'],
    });
    const delivery = async (agoS: number) => {
      await owner.execute(sql`delete from webhook_deliveries`);
      await db.insert(schema.webhookDeliveries).values({
        organizationId: org,
        endpointId: endpoint,
        eventId: uuidv7(),
        eventType: 'email.sent',
        payload: {},
        nextAttemptAt: new Date(Date.now() - agoS * 1000),
      });
    };
    await delivery(10);
    expect(await state('webhooks')).toBe('operational');
    await delivery(600);
    expect(await state('webhooks')).toBe('degraded');
    await delivery(7200);
    expect(await state('webhooks')).toBe('down');
    await owner.execute(sql`delete from webhook_deliveries`);
  });

  it('exposes states only: no counts, ids, addresses or provider names', async () => {
    await beat(1);
    await recipient(300);
    const res = await t.app.inject({ method: 'GET', url: '/v1/platform/health' });
    expect(res.statusCode).toBe(200);
    const text = res.body;
    expect(text).not.toMatch(/secret|private@|example\.com|direct/i);
    for (const c of res.json().data) expect(Object.keys(c).sort()).toEqual(['id', 'name', 'state']);
  });

  it('when the database is down, says so and does not claim the rest is fine', async () => {
    const broken = {
      execute: async () => {
        throw new Error('ECONNREFUSED');
      },
    } as unknown as Db;
    const c = await computeServiceHealth(broken);
    expect(c.find((x) => x.id === 'database')?.state).toBe('down');
    expect(c.filter((x) => x.id !== 'database').every((x) => x.state === 'unknown')).toBe(true);
  });
});
