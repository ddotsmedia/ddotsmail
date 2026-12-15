import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createFixture, seedMessage, type Fixture } from '../engine.support.js';
import { evaluateAbuse, listOpenFlags, reinstateOrg, resolveFlag } from './evaluate.js';
import { evaluateHealth } from './thresholds.js';

describe('thresholds', () => {
  it('ignores small samples', () => {
    expect(evaluateHealth({ sent: 99, bounced: 99, complained: 99 })).toEqual([]);
  });
  it('flags nothing when healthy', () => {
    expect(evaluateHealth({ sent: 1000, bounced: 20, complained: 0 })).toEqual([]);
  });
  it('warns at 5% bounce and suspends at 10%', () => {
    expect(evaluateHealth({ sent: 1000, bounced: 50, complained: 0 })[0]).toMatchObject({
      kind: 'bounce_rate',
      level: 'warning',
    });
    expect(evaluateHealth({ sent: 1000, bounced: 49, complained: 0 })).toEqual([]);
    expect(evaluateHealth({ sent: 1000, bounced: 100, complained: 0 })[0]?.level).toBe('suspend');
  });
  it('warns at 0.1% complaints and suspends at 0.3%', () => {
    expect(evaluateHealth({ sent: 10000, bounced: 0, complained: 10 })[0]?.level).toBe('warning');
    expect(evaluateHealth({ sent: 10000, bounced: 0, complained: 9 })).toEqual([]);
    expect(evaluateHealth({ sent: 10000, bounced: 0, complained: 30 })[0]?.level).toBe('suspend');
  });
});

describe('evaluateAbuse', () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await createFixture();
  });
  afterAll(async () => {
    await f?.t.close();
  });
  const NOW = new Date('2026-06-15T12:00:00Z');
  async function events(type: string, n: number, env = f.environmentId, at = NOW) {
    const { messageId, recipientIds } = await seedMessage(f.t.admin, f, {
      to: Array.from({ length: n }, () => `${uuidv7()}@example.com`),
      outbox: false,
    });
    await f.t.admin.insert(schema.emailEvents).values(
      recipientIds.map((rid) => ({
        organizationId: f.orgId,
        projectId: f.projectId,
        environmentId: env,
        messageId,
        recipientId: rid,
        type,
        occurredAt: at,
        dedupeKey: `${type}:${rid}:${uuidv7()}`,
      })),
    );
  }
  const status = async () =>
    (
      await f.t.admin
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.id, f.orgId))
    )[0]!;

  it('warns once, without suspending, and does not duplicate the open flag', async () => {
    await events('sent', 200);
    await events('bounced', 12); // 6%
    const r1 = await evaluateAbuse(f.t.admin, NOW);
    expect(r1).toMatchObject({ flagged: 1, suspended: 0 });
    await evaluateAbuse(f.t.admin, NOW);
    expect(await listOpenFlags(f.t.admin)).toHaveLength(1);
    expect((await status()).status).toBe('active');
  });

  it('suspends at the hard threshold, records the reason and an audit entry', async () => {
    await events('bounced', 12); // 24/200 = 12%
    const r = await evaluateAbuse(f.t.admin, NOW);
    expect(r.suspended).toBe(1);
    const o = await status();
    expect(o.status).toBe('suspended');
    expect(o.suspensionReason).toMatch(/bounce_rate/);
    const audit = await f.t.admin.select().from(schema.auditLogs);
    expect(audit.some((a) => a.action === 'organization.auto_suspended')).toBe(true);
  });

  it('reinstating resolves flags and audits; re-evaluation suspends again if still bad', async () => {
    await reinstateOrg(f.t.admin, f.orgId, null);
    expect((await status()).status).toBe('active');
    expect(await listOpenFlags(f.t.admin)).toHaveLength(0);
    await evaluateAbuse(f.t.admin, NOW);
    expect((await status()).status).toBe('suspended');
  });

  it('resolveFlag closes one flag', async () => {
    const open = await listOpenFlags(f.t.admin);
    await resolveFlag(f.t.admin, open[0]!.id, null);
    expect((await listOpenFlags(f.t.admin)).length).toBe(open.length - 1);
  });

  it('ignores events older than the window and sandbox traffic', async () => {
    const g = await createFixture();
    try {
      const sb = uuidv7();
      await g.t.admin.insert(schema.environments).values({
        id: sb,
        organizationId: g.orgId,
        projectId: g.projectId,
        name: 'sandbox',
        sandbox: true,
      });
      const old = new Date(NOW.getTime() - 30 * 86_400_000);
      const add = async (type: string, n: number, env: string, at: Date) => {
        const { messageId, recipientIds } = await seedMessage(g.t.admin, g, {
          to: Array.from({ length: n }, () => `${uuidv7()}@example.com`),
          outbox: false,
        });
        await g.t.admin.insert(schema.emailEvents).values(
          recipientIds.map((rid) => ({
            organizationId: g.orgId,
            projectId: g.projectId,
            environmentId: env,
            messageId,
            recipientId: rid,
            type,
            occurredAt: at,
            dedupeKey: `${type}:${rid}:${uuidv7()}`,
          })),
        );
      };
      await add('sent', 300, sb, NOW);
      await add('bounced', 300, sb, NOW);
      await add('sent', 300, g.environmentId, old);
      await add('bounced', 300, g.environmentId, old);
      const run = await evaluateAbuse(g.t.admin, NOW);
      expect(run.suspended).toBe(0);
    } finally {
      await g.t.close();
    }
  });
});
