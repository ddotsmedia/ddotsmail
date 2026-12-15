import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema, uuidv7 } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { createMetrics, refreshDbMetrics } from './index.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.close();
});

describe('database metrics', () => {
  it('reports outbox lag, queue age and counts with fixed-vocabulary labels only', async () => {
    const org = uuidv7(),
      proj = uuidv7(),
      env = uuidv7(),
      msg = uuidv7(),
      rid = uuidv7();
    await t.admin
      .insert(schema.organizations)
      .values({ id: org, name: 'secret-org-name', slug: 'o1' });
    await t.admin
      .insert(schema.projects)
      .values({ id: proj, organizationId: org, name: 'P', slug: 'p' });
    await t.admin
      .insert(schema.environments)
      .values({ id: env, organizationId: org, projectId: proj, name: 'production' });
    await t.admin.insert(schema.emailMessages).values({
      id: msg,
      organizationId: org,
      projectId: proj,
      environmentId: env,
      fromAddress: 'a@b.dev',
      subject: 'top secret subject',
      text: 't',
    });
    await t.admin.insert(schema.emailRecipients).values({
      id: rid,
      organizationId: org,
      messageId: msg,
      type: 'to',
      address: 'private@example.com',
      state: 'queued',
      nextAttemptAt: new Date(Date.now() - 90_000),
    });
    await t.admin.insert(schema.outboxEvents).values({
      organizationId: org,
      aggregateType: 'email_message',
      aggregateId: msg,
      topic: 'email.submitted',
      availableAt: new Date(Date.now() - 120_000),
    });
    const m = createMetrics({ defaults: false });
    await refreshDbMetrics(m, t.admin);
    await refreshDbMetrics(m, t.admin); // counters must not double on re-scrape
    const text = await m.registry.metrics();
    const lag = Number(/^ddotmail_outbox_lag_seconds (\S+)/m.exec(text)![1]);
    expect(lag).toBeGreaterThan(100);
    expect(Number(/^ddotmail_queue_oldest_due_seconds (\S+)/m.exec(text)![1])).toBeGreaterThan(80);
    expect(text).toContain('ddotmail_recipients_pending{state="queued"} 1');
    expect(text).not.toMatch(/secret|private@|example\.com/);
  });
});
