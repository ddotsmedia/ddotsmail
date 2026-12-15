import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, schema, uuidv7 } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import type { ProviderAdapter } from '@ddotmail/providers';
import { sealSecret } from '@ddotmail/engine';
import { chooseProvider, devSimulator, startWorker, type RunningWorker } from './runtime.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:4511';
let t: TestDb;
let w: RunningWorker;
const sent: string[] = [];
const provider: ProviderAdapter = {
  name: 'capture',
  async send(req) {
    sent.push(req.idempotencyKey);
    return { outcome: 'ok', providerMessageId: `cap_${sent.length}` };
  },
};

const posted: { url: string; body: string }[] = [];
beforeAll(async () => {
  t = await createTestDb();
  const adminUrl = new URL(t.ownerUrl);
  adminUrl.username = 'ddotmail_admin';
  adminUrl.password = 'ddotmail_test_pw';
  w = await startWorker({
    databaseAdminUrl: adminUrl.toString(),
    redisUrl: REDIS_URL,
    production: false,
    provider,
    authSecret: 'worker-test-secret',
    webhookPoster: async (url, init) => (posted.push({ url, body: init.body }), { status: 200 }),
    intervals: { relayMs: 100, dueMs: 200, sweepMs: 500 },
  });
});
afterAll(async () => {
  await w?.stop();
  await t?.close();
});

describe('worker runtime', () => {
  it('picks an accepted message off the outbox, sends it and records the result', async () => {
    const orgId = uuidv7(),
      projectId = uuidv7(),
      environmentId = uuidv7(),
      messageId = uuidv7(),
      rid = uuidv7();
    await t.admin.insert(schema.organizations).values({ id: orgId, name: 'W', slug: 'w-test' });
    await t.admin
      .insert(schema.projects)
      .values({ id: projectId, organizationId: orgId, name: 'P', slug: 'p' });
    await t.admin
      .insert(schema.environments)
      .values({ id: environmentId, organizationId: orgId, projectId, name: 'production' });
    await t.admin.insert(schema.emailMessages).values({
      id: messageId,
      organizationId: orgId,
      projectId,
      environmentId,
      fromAddress: 'a@b.dev',
      subject: 's',
      text: 't',
    });
    await t.admin.insert(schema.emailRecipients).values({
      id: rid,
      organizationId: orgId,
      messageId,
      type: 'to',
      address: 'x@example.com',
      nextAttemptAt: new Date(),
    });
    await t.admin.insert(schema.outboxEvents).values({
      organizationId: orgId,
      aggregateType: 'email_message',
      aggregateId: messageId,
      topic: 'email.submitted',
    });

    const deadline = Date.now() + 15_000;
    let state = 'queued';
    while (Date.now() < deadline && state !== 'sent') {
      await new Promise((r) => setTimeout(r, 100));
      const [row] = await t.admin
        .select({ state: schema.emailRecipients.state })
        .from(schema.emailRecipients)
        .where(eq(schema.emailRecipients.id, rid));
      state = row?.state ?? state;
    }
    expect(state).toBe('sent');
    expect(sent).toEqual([`msg-${messageId}`]);
    const [msg] = await t.admin
      .select()
      .from(schema.emailMessages)
      .where(inArray(schema.emailMessages.id, [messageId]));
    expect(msg!.status).toBe('completed');
  }, 30_000);

  it('delivers a queued customer webhook through the polling loop', async () => {
    const [org] = await t.admin.select().from(schema.organizations).limit(1);
    const [env] = await t.admin.select().from(schema.environments).limit(1);
    const [ep] = await t.admin
      .insert(schema.webhookEndpoints)
      .values({
        organizationId: org!.id,
        projectId: env!.projectId,
        environmentId: env!.id,
        url: 'https://hooks.example.com/w',
        events: ['*'],
        secretEnc: sealSecret('whsec_x', 'worker-test-secret'),
      })
      .returning();
    const [del] = await t.admin
      .insert(schema.webhookDeliveries)
      .values({
        organizationId: org!.id,
        endpointId: ep!.id,
        eventId: uuidv7(),
        eventType: 'email.sent',
        payload: { hello: 'world' },
      })
      .returning();
    const deadline = Date.now() + 10_000;
    let state = 'pending';
    while (Date.now() < deadline && state === 'pending') {
      await new Promise((r) => setTimeout(r, 100));
      state = (
        await t.admin
          .select()
          .from(schema.webhookDeliveries)
          .where(eq(schema.webhookDeliveries.id, del!.id))
      )[0]!.state;
    }
    expect(state).toBe('delivered');
    expect(posted).toEqual([{ url: 'https://hooks.example.com/w', body: '{"hello":"world"}' }]);
  }, 20_000);

  it('reports readiness of its dependencies', async () => {
    expect(await w.ready()).toEqual({ db: true, redis: true });
  });
});

describe('provider selection', () => {
  it('uses the simulator only outside production and requires a key in production', () => {
    expect(chooseProvider({ production: false })).toBe(devSimulator);
    expect(() => chooseProvider({ production: true })).toThrow(/At least one provider/);
    expect(chooseProvider({ production: true, resendApiKey: 're_x' }).name).toBe('resend');
  });
  it('returns the single adapter, or a router in the configured order when several are set', () => {
    expect(chooseProvider({ production: true, sendgridApiKey: 'SG.x' }).name).toBe('sendgrid');
    const both = chooseProvider({
      production: true,
      resendApiKey: 're_x',
      sendgridApiKey: 'SG.x',
      providerOrder: ['sendgrid', 'resend'],
    });
    expect(both.name).toBe('router');
    expect(
      chooseProvider({
        production: true,
        resendApiKey: 're_x',
        providerOrder: ['sendgrid', 'resend'],
      }).name,
    ).toBe('resend');
  });
  it('rejects unknown provider names', () => {
    expect(() => chooseProvider({ production: false, providerOrder: ['mailgun'] })).toThrow(
      /Unknown provider/,
    );
  });
});
