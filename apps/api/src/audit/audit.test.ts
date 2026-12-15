import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, withTenant } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';
import { sanitize } from './audit.js';

let t: TestApp;
let cookie: string;
let orgId: string;
let userId: string;

async function pgFail(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} ${err.cause?.message ?? ''}`;
  }
  throw new Error('expected failure');
}

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie, userId } = await t.signUp('audit@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'A', slug: 'audit' })).body.data.id;
  const p = await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' });
  const envs = await t.req(
    cookie,
    'GET',
    `/v1/orgs/${orgId}/projects/${p.body.data.id}/environments`,
  );
  await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects/${p.body.data.id}/environments`, {
    name: 'staging',
  });
  await t.req(
    cookie,
    'POST',
    `/v1/orgs/${orgId}/projects/${p.body.data.id}/environments/${envs.body.data[0].id}/keys`,
    {
      name: 'ci',
      scopes: ['emails:send'],
    },
  );
});
afterAll(async () => {
  await t?.close();
});

describe('audit log', () => {
  it('records the mutating actions with actor and target', async () => {
    const r = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/audit-logs`);
    expect(r.status).toBe(200);
    const actions = r.body.data.map((x: Json) => x.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'organization.created',
        'project.created',
        'environment.created',
        'apikey.created',
      ]),
    );
    const created = r.body.data.find((x: Json) => x.action === 'apikey.created');
    expect(created.actorUserId).toBe(userId);
    expect(created.targetType).toBe('api_key');
  });

  it('never stores credentials in metadata', async () => {
    const rows = await t.db.admin.select().from(schema.auditLogs);
    expect(JSON.stringify(rows)).not.toMatch(/ddm_[0-9a-f]{12}_[A-Za-z0-9_-]{43}/);
    expect(sanitize({ token: 'x', nested: { password: 'p', ok: 1 }, ok: 2 })).toEqual({
      nested: { ok: 1 },
      ok: 2,
    });
  });

  it('app role cannot UPDATE, DELETE or TRUNCATE (privileges)', async () => {
    await withTenant(t.db.app, { orgId }, async (tx) => {
      expect(await pgFail(tx.execute(sql`update audit_logs set action = 'x'`))).toMatch(
        /permission denied/,
      );
    });
    await withTenant(t.db.app, { orgId }, async (tx) => {
      expect(await pgFail(tx.execute(sql`delete from audit_logs`))).toMatch(/permission denied/);
    });
    expect(await pgFail(t.db.app.execute(sql`truncate audit_logs`))).toMatch(/permission denied/);
  });

  it('even the admin and owner roles are blocked (privileges and trigger)', async () => {
    expect(await pgFail(t.db.admin.execute(sql`delete from audit_logs`))).toMatch(
      /permission denied/,
    );
    expect(await pgFail(t.db.owner.execute(sql`update audit_logs set action = 'x'`))).toMatch(
      /append-only/,
    );
    expect(await pgFail(t.db.owner.execute(sql`delete from audit_logs`))).toMatch(/append-only/);
    expect(await pgFail(t.db.owner.execute(sql`truncate audit_logs`))).toMatch(/append-only/);
    const rows = await t.db.admin
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.organizationId, orgId));
    expect(rows.length).toBeGreaterThanOrEqual(4);
  });

  it('is tenant scoped and role gated', async () => {
    const other = await t.signUp('other-audit@example.com');
    const o2 = (await t.req(other.cookie, 'POST', '/v1/orgs', { name: 'B', slug: 'audit-b' })).body
      .data.id;
    const mine = await t.req(other.cookie, 'GET', `/v1/orgs/${o2}/audit-logs`);
    expect(mine.body.data.every((x: Json) => x.organizationId === o2)).toBe(true);
    expect((await t.req(other.cookie, 'GET', `/v1/orgs/${orgId}/audit-logs`)).status).toBe(404);
  });
});
