import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Reflector } from '@nestjs/core';
import { eq, schema } from '@ddotmail/db';
import { AccessGuard } from '../access/access.guard.js';
import { ApiKeyAccess } from '../access/access.js';
import { createTestApp, type Json, type TestApp } from '../test-app.js';
import { generateKey } from './key-crypto.js';

let t: TestApp;
let cookie: string;
let base: string;
let envId: string;
let orgId: string;
let projectId: string;

// The secret may itself contain '_' (base64url), so never split on it.
const secretOf = (token: string) => token.slice(token.indexOf('_', 4) + 1);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const whoami = (token: string) =>
  t.app.inject({ method: 'GET', url: '/v1/whoami', headers: bearer(token) });

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('keys@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'K', slug: 'keys' })).body.data.id;
  projectId = (await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' }))
    .body.data.id;
  const envs = await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`);
  envId = envs.body.data.find((e: Json) => e.name === 'production').id;
  base = `/v1/orgs/${orgId}/projects/${projectId}/environments/${envId}/keys`;
});
afterAll(async () => {
  await t?.close();
});

async function newKey(body: object = { name: 'ci', scopes: ['emails:send'] }) {
  const r = await t.req(cookie, 'POST', base, body);
  expect(r.status).toBe(201);
  return r.body.data as { id: string; token: string; prefix: string };
}

describe('api keys', () => {
  it('shows the token once and stores only a hash', async () => {
    const k = await newKey();
    expect(k.token).toMatch(/^ddm_[0-9a-f]{12}_/);
    const list = await t.req(cookie, 'GET', base);
    const listed = list.body.data.find((x: Json) => x.id === k.id);
    expect(listed).toBeDefined();
    expect(JSON.stringify(list.body)).not.toContain(secretOf(k.token));
    expect(listed.keyHash).toBeUndefined();
    const [row] = await t.db.admin.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, k.id));
    expect(row!.keyHash).toHaveLength(32);
    expect(row!.keyHash.toString('utf8')).not.toContain(secretOf(k.token));
  });

  it('authenticates, binds to its environment and records last use', async () => {
    const k = await newKey();
    const res = await whoami(k.token);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      organizationId: orgId,
      projectId,
      environmentId: envId,
      scopes: ['emails:send'],
    });
    await new Promise((r) => setTimeout(r, 100));
    const [row] = await t.db.admin.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, k.id));
    expect(row!.lastUsedAt).not.toBeNull();
  });

  it('rejects missing, malformed, unknown and wrong-secret keys identically (401)', async () => {
    const k = await newKey();
    const wrong = k.token.slice(0, -1) + (k.token.endsWith('A') ? 'B' : 'A');
    const unknown = generateKey('x').token;
    for (const h of [{}, bearer('nope'), bearer(wrong), bearer(unknown)]) {
      const r = await t.app.inject({ method: 'GET', url: '/v1/whoami', headers: h });
      expect(r.statusCode).toBe(401);
      expect(r.json().message).toBe('Unauthorized');
    }
  });

  it('a session cookie cannot be used on an API-key route', async () => {
    expect((await t.req(cookie, 'GET', '/v1/whoami')).status).toBe(401);
  });

  it('an API key cannot be used on user routes', async () => {
    const k = await newKey();
    const r = await t.app.inject({
      method: 'GET',
      url: `/v1/orgs/${orgId}`,
      headers: bearer(k.token),
    });
    expect(r.statusCode).toBe(401);
  });

  it('revoked keys stop working immediately', async () => {
    const k = await newKey();
    expect((await whoami(k.token)).statusCode).toBe(200);
    const del = await t.req(cookie, 'DELETE', `${base}/${k.id}`);
    expect(del.status).toBe(200);
    expect(del.body.data.revokedAt).not.toBeNull();
    expect((await whoami(k.token)).statusCode).toBe(401);
  });

  it('expired keys are rejected', async () => {
    const k = await newKey();
    await t.db.admin
      .update(schema.apiKeys)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.apiKeys.id, k.id));
    expect((await whoami(k.token)).statusCode).toBe(401);
  });

  it('validates scopes and names', async () => {
    expect((await t.req(cookie, 'POST', base, { name: 'x', scopes: ['root'] })).status).toBe(400);
    expect((await t.req(cookie, 'POST', base, { name: 'x', scopes: [] })).status).toBe(400);
    expect((await t.req(cookie, 'POST', base, { scopes: ['emails:send'] })).status).toBe(400);
  });

  it('refuses an environment from another project (404)', async () => {
    const other = await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, {
      name: 'Q',
      slug: 'q',
    });
    const r = await t.req(
      cookie,
      'POST',
      `/v1/orgs/${orgId}/projects/${other.body.data.id}/environments/${envId}/keys`,
      { name: 'x', scopes: ['emails:send'] },
    );
    expect(r.status).toBe(404);
  });

  it('enforces required scopes (guard level)', async () => {
    const k = generateKey('pepper');
    const row = {
      id: 'k',
      organization_id: 'o',
      project_id: 'p',
      environment_id: 'e',
      key_hash: k.hash,
      scopes: ['emails:read'],
      expires_at: null,
      revoked_at: null,
    };
    class H {
      @ApiKeyAccess('emails:send')
      handler() {}
    }
    const guard = new AccessGuard(
      new Reflector(),
      {} as never,
      { execute: async () => ({ rows: [row] }) } as never,
      'pepper',
    );
    const ctx = (req: object) =>
      ({
        getHandler: () => H.prototype.handler,
        getClass: () => H,
        switchToHttp: () => ({ getRequest: () => req }),
      }) as never;
    const req = { headers: { authorization: `Bearer ${k.token}` } };
    await expect(guard.canActivate(ctx(req))).rejects.toMatchObject({ status: 403 });
    row.scopes = ['emails:send'];
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);
  });
});
