import { Controller, Get, Inject } from '@nestjs/common';
import { afterAll, describe, expect, it } from 'vitest';
import { schema, type Db } from '@ddotmail/db';
import { RequirePermission } from '../access/access.js';
import { DB } from '../auth/tokens.js';
import { createTestApp, type TestApp } from '../test-app.js';
import { runIsolation, seedTenant } from './isolation.support.js';

const apps: TestApp[] = [];
afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

/** A route that forgot its tenant filter. With RLS bypassed it would leak every tenant's projects. */
@Controller('v1/orgs/:orgId/leaky-projects')
class LeakyController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get()
  @RequirePermission('project:read')
  async list() {
    return { data: await this.db.select().from(schema.projects) };
  }
}

describe('two-tenant isolation (generated from the route registry)', () => {
  it('holds with RLS as the second layer (production setup)', async () => {
    const t = await createTestApp();
    apps.push(t);
    const [a, b] = [await seedTenant(t, 'alpha'), await seedTenant(t, 'bravo')];
    expect(await runIsolation(t, a, b)).toEqual([]);
  }, 60_000);

  it('holds on application-level scoping alone (RLS bypassed)', async () => {
    const t = await createTestApp({ dbRole: 'admin' });
    apps.push(t);
    const [a, b] = [await seedTenant(t, 'charlie'), await seedTenant(t, 'delta')];
    expect(await runIsolation(t, a, b)).toEqual([]);
  }, 60_000);

  it('FAILS when a tenant filter is removed (suite is sensitive)', async () => {
    const t = await createTestApp({ dbRole: 'admin', extraControllers: [LeakyController] });
    apps.push(t);
    const [a, b] = [await seedTenant(t, 'echo'), await seedTenant(t, 'foxtrot')];
    const violations = await runIsolation(t, a, b);
    expect(
      violations.some((v) => v.includes('leaky-projects') && v.includes('leaks tenant B id')),
    ).toBe(true);
  }, 60_000);

  it('RLS alone still contains the leaky route (defence in depth)', async () => {
    const t = await createTestApp({ extraControllers: [LeakyController] });
    apps.push(t);
    const [a, b] = [await seedTenant(t, 'golf'), await seedTenant(t, 'hotel')];
    expect(await runIsolation(t, a, b)).toEqual([]);
  }, 60_000);
});
