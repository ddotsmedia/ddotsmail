import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema, uuidv7, withTenant } from './index.js';
import { createTestDb, type TestDb } from './testing.js';

const { organizations, memberships, projects, environments, apiKeys, users } = schema;

let t: TestDb;

/** drizzle wraps driver errors; match against the underlying Postgres message. */
async function pgFail(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} ${err.cause?.message ?? ''}`;
  }
  throw new Error('expected the query to fail');
}

const A = { org: uuidv7(), user: uuidv7() };
const B = { org: uuidv7(), user: uuidv7() };
const projA = uuidv7();
const projB = uuidv7();

async function seedOrg(o: { org: string; user: string }, slug: string, proj: string) {
  await t.admin.insert(users).values({ id: o.user, name: slug, email: `${slug}@example.com` });
  await withTenant(t.app, { orgId: o.org, userId: o.user }, async (tx) => {
    await tx.insert(organizations).values({ id: o.org, name: slug, slug });
    await tx.insert(memberships).values({ organizationId: o.org, userId: o.user, role: 'owner' });
    await tx.insert(projects).values({ id: proj, organizationId: o.org, name: slug, slug });
  });
}

beforeAll(async () => {
  t = await createTestDb();
  await seedOrg(A, 'a', projA);
  await seedOrg(B, 'b', projB);
});
afterAll(async () => {
  await t?.close();
});

describe('row level security', () => {
  it('app role is neither owner nor bypassrls', async () => {
    const r = await t.app.execute(
      sql`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`,
    );
    expect(r.rows[0]).toMatchObject({ rolbypassrls: false, rolsuper: false });
    const o = await t.app.execute(
      sql`select tableowner from pg_tables where tablename = 'projects'`,
    );
    expect((o.rows[0] as { tableowner: string }).tableowner).not.toBe('ddotmail_app');
  });

  it('without tenant context every tenant table is empty (deny by default)', async () => {
    for (const tbl of [organizations, memberships, projects, environments, apiKeys]) {
      expect(await t.app.select().from(tbl)).toHaveLength(0);
    }
  });

  it('tenant A sees only its own rows', async () => {
    await withTenant(t.app, { orgId: A.org }, async (tx) => {
      const rows = await tx.select().from(projects);
      expect(rows.map((r) => r.id)).toEqual([projA]);
      expect(await tx.select().from(projects).where(eq(projects.id, projB))).toHaveLength(0);
    });
  });

  it('cannot insert a row for another tenant (WITH CHECK)', async () => {
    const msg = await pgFail(
      withTenant(t.app, { orgId: A.org }, (tx) =>
        tx.insert(projects).values({ organizationId: B.org, name: 'x', slug: 'x' }),
      ),
    );
    expect(msg).toMatch(/row-level security/);
  });

  it('cannot update or delete another tenant rows (silently 0 rows)', async () => {
    await withTenant(t.app, { orgId: A.org }, async (tx) => {
      const upd = await tx
        .update(projects)
        .set({ name: 'hacked' })
        .where(eq(projects.id, projB))
        .returning();
      expect(upd).toHaveLength(0);
      const del = await tx.delete(projects).where(eq(projects.id, projB)).returning();
      expect(del).toHaveLength(0);
    });
    const still = await t.admin.select().from(projects).where(eq(projects.id, projB));
    expect(still[0]?.name).toBe('b');
  });

  it('a user can list their own memberships across orgs via user context only', async () => {
    const rows = await withTenant(t.app, { userId: A.user }, (tx) => tx.select().from(memberships));
    expect(rows.map((r) => r.organizationId)).toEqual([A.org]);
    const orgs = await withTenant(t.app, { userId: A.user }, (tx) =>
      tx.select().from(organizations),
    );
    expect(orgs.map((r) => r.id)).toEqual([A.org]);
  });

  it('composite FKs stop cross-tenant references', async () => {
    const msg = await pgFail(
      t.admin
        .insert(environments)
        .values({ organizationId: A.org, projectId: projB, name: 'production' }),
    );
    expect(msg).toMatch(/environments_org_project_fk/);
  });

  it('tenant context does not leak across pooled connections', async () => {
    await withTenant(t.app, { orgId: A.org }, (tx) => tx.select().from(projects));
    expect(await t.app.select().from(projects)).toHaveLength(0);
  });

  it('rejects non-UUID context values', async () => {
    await expect(
      withTenant(t.app, { orgId: "x'; drop table users;--" }, async () => 1),
    ).rejects.toThrow(/UUID/);
  });

  it('the last owner cannot be removed or demoted', async () => {
    expect(
      await pgFail(
        withTenant(t.app, { orgId: A.org }, (tx) =>
          tx.delete(memberships).where(eq(memberships.userId, A.user)),
        ),
      ),
    ).toMatch(/last owner/);
    expect(
      await pgFail(
        withTenant(t.app, { orgId: A.org }, (tx) =>
          tx.update(memberships).set({ role: 'viewer' }).where(eq(memberships.userId, A.user)),
        ),
      ),
    ).toMatch(/last owner/);
  });

  it('admin role bypasses RLS (audited paths only)', async () => {
    const rows = await t.admin.select().from(projects);
    expect(rows).toHaveLength(2);
  });
  it('tenants cannot change suspension or warm-up columns', async () => {
    for (const set of [
      { status: 'suspended' },
      { warmupExempt: true },
      { suspensionReason: 'x' },
    ]) {
      expect(
        await pgFail(
          withTenant(t.app, { orgId: A.org }, (tx) =>
            tx.update(organizations).set(set).where(eq(organizations.id, A.org)),
          ),
        ),
      ).toMatch(/platform may change|permission denied/);
    }
    await withTenant(t.app, { orgId: A.org }, (tx) =>
      tx.update(organizations).set({ name: 'renamed' }).where(eq(organizations.id, A.org)),
    );
  });

  it('billing tables are read-only to tenants and abuse flags are invisible', async () => {
    expect(
      await pgFail(
        withTenant(t.app, { orgId: A.org }, (tx) =>
          tx.insert(schema.invoices).values({
            organizationId: A.org,
            number: 'X-1',
            status: 'paid',
            amountMinor: 1,
            currency: 'USD',
            periodStart: new Date(),
            periodEnd: new Date(),
          } as never),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(
      await pgFail(
        withTenant(t.app, { orgId: A.org }, (tx) =>
          tx.update(schema.plans).set({ includedEmails: 1e9 }),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(
      await pgFail(
        withTenant(t.app, { orgId: A.org }, (tx) => tx.select().from(schema.abuseFlags)),
      ),
    ).toMatch(/permission denied/);
  });
});
