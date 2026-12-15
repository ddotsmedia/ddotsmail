import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { authenticateSmtp, smtpPepper } from '@ddotmail/engine';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let viewer: string;
let base: string;

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('smtpc@example.com'));
  const orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'S', slug: 'smtpc' })).body.data
    .id;
  const projectId = (
    await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' })
  ).body.data.id;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  const envId = envs.body.data[0].id;
  base = `/v1/orgs/${orgId}/projects/${projectId}/environments/${envId}/smtp-credentials`;
  const v = await t.signUp('smtpc-viewer@example.com');
  viewer = v.cookie;
  await t.db.admin
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: v.userId, role: 'viewer' });
});
afterAll(async () => {
  await t?.close();
});

describe('SMTP credentials', () => {
  it('shows the password once, stores only an HMAC, and authenticates until revoked', async () => {
    const r = await t.req(cookie, 'POST', base, { name: 'prod relay' });
    expect(r.status).toBe(201);
    const { id, username, password } = r.body.data as Json;
    expect(username).toMatch(/^smtp_[0-9a-f]{12}$/);
    expect(password.length).toBeGreaterThanOrEqual(43);
    const list = await t.req(cookie, 'GET', base);
    expect(JSON.stringify(list.body)).not.toContain(password);
    expect(list.body.data[0].passwordHash).toBeUndefined();
    const [row] = await t.db.admin
      .select()
      .from(schema.smtpCredentials)
      .where(eq(schema.smtpCredentials.id, id));
    expect(row!.passwordHash.toString('utf8')).not.toContain(password);

    const pepper = smtpPepper('test-secret-test-secret-test-secret-123');
    expect(await authenticateSmtp(t.db.app, pepper, username, password)).toMatchObject({
      credentialId: id,
    });
    expect(await authenticateSmtp(t.db.app, pepper, username, password + 'x')).toBeNull();
    expect(await authenticateSmtp(t.db.app, pepper, 'smtp_nobody', password)).toBeNull();

    const audit = JSON.stringify(await t.db.admin.select().from(schema.auditLogs));
    expect(audit).toContain('smtp_credential.created');
    expect(audit).not.toContain(password);

    expect((await t.req(cookie, 'DELETE', `${base}/${id}`)).status).toBe(200);
    expect(await authenticateSmtp(t.db.app, pepper, username, password)).toBeNull();
  });

  it('is permission-gated', async () => {
    expect((await t.req(viewer, 'POST', base, { name: 'x' })).status).toBe(403);
    expect((await t.req(viewer, 'GET', base)).status).toBe(200);
  });
});
