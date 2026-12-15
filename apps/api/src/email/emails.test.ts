import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@ddotmail/db';
import { createTestApp, type Json, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
let orgId: string;
let projectId: string;
let prodEnv: string;
let devEnv: string;
let prodToken: string;
let devToken: string;
let readOnlyToken: string;

const mail = {
  from: 'Acme <hello@acme.dev>',
  to: ['a@example.com'],
  cc: ['c@example.com'],
  subject: 'Welcome',
  html: '<p>Hi</p>',
};
const api = (
  token: string,
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  t.app
    .inject({ method, url, payload, headers: { authorization: `Bearer ${token}`, ...headers } })
    .then((r) => ({ status: r.statusCode, body: r.json() as Json, headers: r.headers }));

async function newKey(envId: string, scopes: string[]): Promise<string> {
  const r = await t.req(
    cookie,
    'POST',
    `/v1/orgs/${orgId}/projects/${projectId}/environments/${envId}/keys`,
    { name: 'k', scopes },
  );
  return r.body.data.token;
}

beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('mail@example.com'));
  orgId = (await t.req(cookie, 'POST', '/v1/orgs', { name: 'M', slug: 'mail' })).body.data.id;
  projectId = (await t.req(cookie, 'POST', `/v1/orgs/${orgId}/projects`, { name: 'P', slug: 'p' }))
    .body.data.id;
  const envs = (await t.req(cookie, 'GET', `/v1/orgs/${orgId}/projects/${projectId}/environments`))
    .body.data as Json[];
  prodEnv = envs.find((e) => e.name === 'production').id;
  devEnv = envs.find((e) => e.name === 'development').id; // sandbox
  await t.verifyDomain(orgId, projectId, 'acme.dev');
  prodToken = await newKey(prodEnv, ['emails:send', 'emails:read']);
  devToken = await newKey(devEnv, ['emails:send', 'emails:read']);
  readOnlyToken = await newKey(prodEnv, ['emails:read']);
});
afterAll(async () => {
  await t?.close();
});

describe('POST /v1/emails (engine)', () => {
  it('persists message, recipients, queued events and an outbox event in one go', async () => {
    const r = await api(prodToken, 'POST', '/v1/emails', mail);
    expect(r.status).toBe(202);
    const id = r.body.data.id as string;
    expect(r.body.data.recipients.map((x: Json) => [x.type, x.address, x.state])).toEqual([
      ['to', 'a@example.com', 'queued'],
      ['cc', 'c@example.com', 'queued'],
    ]);
    const msgs = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, id));
    expect(msgs[0]).toMatchObject({
      status: 'accepted',
      environmentId: prodEnv,
      fromAddress: mail.from,
    });
    const events = await t.db.admin
      .select()
      .from(schema.emailEvents)
      .where(eq(schema.emailEvents.messageId, id));
    expect(events.map((e) => e.type)).toEqual(['queued', 'queued']);
    const outbox = await t.db.admin
      .select()
      .from(schema.outboxEvents)
      .where(eq(schema.outboxEvents.aggregateId, id));
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ topic: 'email.submitted', dispatchedAt: null });
    expect(JSON.stringify(outbox[0]!.payload)).not.toContain('example.com'); // no addresses in the outbox
  });

  it('is atomic: a failure leaves no partial rows', async () => {
    const before = await t.db.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailMessages);
    // Force a failure after the message insert by violating a CHECK on stream via raw body bypass: unknown stream is rejected by Zod, so use a duplicate recipient in the DB layer instead.
    const { submitEmail } = await import('@ddotmail/engine');
    await expect(
      submitEmail(
        t.db.app,
        {
          orgId,
          projectId,
          environmentId: prodEnv,
          apiKeyId: '00000000-0000-0000-0000-000000000000',
        },
        { ...mail, stream: 'bogus' as never } as never,
      ),
    ).rejects.toThrow();
    const after = await t.db.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailMessages);
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('requires the emails:send scope', async () => {
    expect((await api(readOnlyToken, 'POST', '/v1/emails', mail)).status).toBe(403);
    expect((await api('', 'POST', '/v1/emails', mail)).status).toBe(401);
  });

  it('validates input with problem+json', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: '/v1/emails',
      payload: { from: 'x', to: [], subject: '' },
      headers: { authorization: `Bearer ${prodToken}` },
    });
    expect(r.statusCode).toBe(400);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.json()).toMatchObject({ type: 'about:blank', status: 400, title: 'Bad Request' });
    expect(r.json().errors.length).toBeGreaterThan(0);
  });
});

describe('idempotency', () => {
  it('replays the original response for the same key and body', async () => {
    const h = { 'idempotency-key': 'order-1001' };
    const first = await api(prodToken, 'POST', '/v1/emails', mail, h);
    const second = await api(prodToken, 'POST', '/v1/emails', mail, h);
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
    const n = await t.db.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.subject, 'Welcome'));
    expect(n[0]!.n).toBeGreaterThan(0);
  });

  it('returns 422 when the key is reused with a different body', async () => {
    const h = { 'idempotency-key': 'order-1002' };
    await api(prodToken, 'POST', '/v1/emails', mail, h);
    const r = await api(prodToken, 'POST', '/v1/emails', { ...mail, subject: 'Different' }, h);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('idempotency_conflict');
  });

  it('sends exactly one message under concurrent identical requests', async () => {
    const h = { 'idempotency-key': 'race-1' };
    const rs = await Promise.all(
      Array.from({ length: 8 }, () =>
        api(prodToken, 'POST', '/v1/emails', { ...mail, subject: 'Race' }, h),
      ),
    );
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect(rs.filter((r) => r.status === 202)).toHaveLength(1);
    const n = await t.db.admin
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.subject, 'Race'));
    expect(n[0]!.n).toBe(1);
  });

  it('rejects malformed keys', async () => {
    expect(
      (
        await api(prodToken, 'POST', '/v1/emails', mail, {
          'idempotency-key': 'bad key with spaces',
        })
      ).status,
    ).toBe(400);
  });
});

describe('GET /v1/emails', () => {
  it('reads one message with recipients, and its events', async () => {
    const sent = await api(prodToken, 'POST', '/v1/emails', { ...mail, subject: 'Readable' });
    const id = sent.body.data.id;
    const one = await api(prodToken, 'GET', `/v1/emails/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.data).toMatchObject({ id, subject: 'Readable', status: 'accepted' });
    const ev = await api(prodToken, 'GET', `/v1/emails/${id}/events`);
    expect(ev.body.data.map((e: Json) => e.type)).toEqual(['queued', 'queued']);
  });

  it('paginates newest first with a cursor', async () => {
    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await api(
        prodToken,
        'GET',
        `/v1/emails?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(r.status).toBe(200);
      all.push(...r.body.data.map((m: Json) => m.id));
      cursor = r.body.next_cursor;
    } while (cursor);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect((await api(prodToken, 'GET', '/v1/emails?cursor=garbage')).status).toBe(400);
  });

  it('404s for unknown or malformed ids', async () => {
    expect((await api(prodToken, 'GET', '/v1/emails/not-a-uuid')).status).toBe(404);
    expect(
      (await api(prodToken, 'GET', '/v1/emails/0198a000-0000-7000-8000-000000000000')).status,
    ).toBe(404);
  });

  it('a key only sees its own environment', async () => {
    const sent = await api(prodToken, 'POST', '/v1/emails', { ...mail, subject: 'Prod only' });
    expect((await api(devToken, 'GET', `/v1/emails/${sent.body.data.id}`)).status).toBe(404);
    const devList = await api(devToken, 'GET', '/v1/emails?limit=100');
    expect(devList.body.data.every((m: Json) => m.subject !== 'Prod only')).toBe(true);
  });
});

describe('sandbox environments never reach a provider', () => {
  it('completes internally with delivered events and writes no outbox event', async () => {
    const r = await api(devToken, 'POST', '/v1/emails', { ...mail, subject: 'Sandboxed' });
    expect(r.status).toBe(202);
    const id = r.body.data.id;
    expect(r.body.data.recipients.every((x: Json) => x.state === 'delivered')).toBe(true);
    const msg = await t.db.admin
      .select()
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.id, id));
    expect(msg[0]!.status).toBe('completed');
    const events = await t.db.admin
      .select()
      .from(schema.emailEvents)
      .where(eq(schema.emailEvents.messageId, id));
    expect(events.map((e) => e.type).sort()).toEqual([
      'delivered',
      'delivered',
      'queued',
      'queued',
      'sent',
      'sent',
    ]);
    expect(events.every((e) => (e.payload as Json).sandbox === true)).toBe(true);
    const outbox = await t.db.admin
      .select()
      .from(schema.outboxEvents)
      .where(eq(schema.outboxEvents.aggregateId, id));
    expect(outbox).toHaveLength(0);
  });

  it('no sandbox message ever has an outbox event or a queued recipient', async () => {
    const sandboxMsgs = await t.db.admin
      .select({ id: schema.emailMessages.id })
      .from(schema.emailMessages)
      .where(eq(schema.emailMessages.environmentId, devEnv));
    expect(sandboxMsgs.length).toBeGreaterThan(0);
    for (const m of sandboxMsgs) {
      expect(
        await t.db.admin
          .select()
          .from(schema.outboxEvents)
          .where(eq(schema.outboxEvents.aggregateId, m.id)),
      ).toHaveLength(0);
      const recs = await t.db.admin
        .select()
        .from(schema.emailRecipients)
        .where(eq(schema.emailRecipients.messageId, m.id));
      expect(recs.every((x) => x.state === 'delivered' && x.nextAttemptAt === null)).toBe(true);
    }
  });
});

describe('email_events is append-only', () => {
  it('app and owner roles cannot update or delete events', async () => {
    const fail = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        const err = e as Error & { cause?: Error };
        return `${err.message} ${err.cause?.message ?? ''}`;
      }
      return 'no error';
    };
    expect(await fail(t.db.owner.execute(sql`update email_events set type = 'failed'`))).toMatch(
      /append-only/,
    );
    expect(await fail(t.db.owner.execute(sql`delete from email_events`))).toMatch(/append-only/);
    expect(await fail(t.db.admin.execute(sql`delete from email_events`))).toMatch(
      /permission denied/,
    );
  });

  it('returns 429 quota_exceeded with retry-after, and sandbox sends are not limited', async () => {
    await t.db.admin
      .update(schema.plans)
      .set({ limits: { daily_emails: 1 } })
      .where(eq(schema.plans.code, 'free'));
    try {
      const many = { ...mail, to: ['x1@example.com', 'x2@example.com', 'x3@example.com'] };
      const r = await api(prodToken, 'POST', '/v1/emails', many);
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('quota_exceeded');
      expect(r.headers['retry-after']).toBeDefined();
      expect(r.body.scope).toBe('daily');
      expect(r.body.limit).toBe(1);
      const sb = await api(devToken, 'POST', '/v1/emails', many);
      expect(sb.status).toBe(202);
    } finally {
      await t.db.admin
        .update(schema.plans)
        .set({ limits: { daily_emails: 100 } })
        .where(eq(schema.plans.code, 'free'));
    }
  });

  it('returns 403 account_suspended for a suspended organization', async () => {
    await t.db.admin
      .update(schema.organizations)
      .set({ status: 'suspended' })
      .where(eq(schema.organizations.id, orgId));
    try {
      const r = await api(prodToken, 'POST', '/v1/emails', mail);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('account_suspended');
    } finally {
      await t.db.admin
        .update(schema.organizations)
        .set({ status: 'active' })
        .where(eq(schema.organizations.id, orgId));
    }
  });
});
