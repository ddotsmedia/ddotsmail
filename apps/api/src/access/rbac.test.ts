import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema, uuidv7 } from '@ddotmail/db';
import { ROLES, can } from '@ddotmail/shared';
import { createTestApp, type TestApp } from '../test-app.js';
import { RouteRegistry, type RouteInfo } from './route-registry.js';

let t: TestApp;
let routes: RouteInfo[];
let params: Record<string, string>;
const sessions: Record<string, string> = {};
let outsider: string;

const fill = (path: string) => path.replace(/:(\w+)/g, (_, k: string) => params[k] ?? uuidv7());
const call = (cookie: string | undefined, r: RouteInfo) =>
  t.req(
    cookie,
    r.method as 'GET' | 'POST' | 'DELETE' | 'PATCH',
    fill(r.path),
    r.method === 'GET' ? undefined : {},
  );

beforeAll(async () => {
  t = await createTestApp();
  routes = t.app.get(RouteRegistry).list();

  const owner = await t.signUp('owner@example.com');
  sessions.owner = owner.cookie;
  const org = await t.req(owner.cookie, 'POST', '/v1/orgs', { name: 'Acme', slug: 'acme' });
  const orgId = org.body.data.id as string;
  const project = await t.req(owner.cookie, 'POST', `/v1/orgs/${orgId}/projects`, {
    name: 'Web',
    slug: 'web',
  });
  const envs = await t.req(
    owner.cookie,
    'GET',
    `/v1/orgs/${orgId}/projects/${project.body.data.id}/environments`,
  );
  params = { orgId, projectId: project.body.data.id, environmentId: envs.body.data[0].id };

  for (const role of ROLES.filter((r) => r !== 'owner')) {
    const u = await t.signUp(`${role}@example.com`);
    sessions[role] = u.cookie;
    await t.db.admin
      .insert(schema.memberships)
      .values({ organizationId: orgId, userId: u.userId, role });
  }
  outsider = (await t.signUp('outsider@example.com')).cookie;
});
afterAll(async () => {
  await t?.close();
});

describe('access rules', () => {
  it('every route declares an access rule (deny by default otherwise)', () => {
    expect(routes.length).toBeGreaterThan(5);
    const missing = routes.filter((r) => !r.rule).map((r) => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
  });

  it('only health, auth, the signed provider webhook and platform info are public', () => {
    const pub = routes.filter((r) => r.rule?.kind === 'public').map((r) => r.controller);
    expect(new Set(pub)).toEqual(
      new Set([
        'HealthController',
        'AuthController',
        'InboundWebhooksController',
        'PublicPlatformController',
      ]),
    );
  });

  it('a route with no annotation is rejected by the guard', async () => {
    // Direct guard check with an unannotated handler.
    const { AccessGuard } = await import('./access.guard.js');
    const { Reflector } = await import('@nestjs/core');
    const guard = new AccessGuard(new Reflector(), {} as never, {} as never, 'pepper', []);
    const ctx = { getHandler: () => function h() {}, getClass: () => class C {} } as never;
    await expect(guard.canActivate(ctx)).rejects.toThrow(/no access rule/);
  });

  it('unauthenticated requests get 401 on every protected route', async () => {
    for (const r of routes.filter((x) => x.rule && x.rule.kind !== 'public')) {
      expect((await call(undefined, r)).status, `${r.method} ${r.path}`).toBe(401);
    }
  });

  it('non-admins, org owners included, get 404 on every platform admin route', async () => {
    const admin = routes.filter((x) => x.rule?.kind === 'platform_admin');
    expect(admin.length).toBeGreaterThan(20);
    for (const r of admin) {
      for (const c of [sessions.owner, outsider])
        expect((await call(c, r)).status, `${r.method} ${r.path}`).toBe(404);
    }
  });

  it('non-members get 404 on every org route (no existence leak)', async () => {
    for (const r of routes.filter((x) => x.rule?.kind === 'org')) {
      expect((await call(outsider, r)).status, `${r.method} ${r.path}`).toBe(404);
    }
  });
});

describe('role x route matrix', () => {
  for (const role of ROLES) {
    it(`${role}`, async () => {
      for (const r of routes.filter((x) => x.rule?.kind === 'org')) {
        const rule = r.rule as { kind: 'org'; permission: Parameters<typeof can>[1] };
        const res = await call(sessions[role], r);
        const label = `${role} ${r.method} ${r.path}`;
        if (can(role, rule.permission)) {
          expect([401, 403], label).not.toContain(res.status);
        } else {
          expect(res.status, label).toBe(403);
        }
      }
    });
  }
});
