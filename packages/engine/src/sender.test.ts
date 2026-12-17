import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { MAX_ATTEMPTS } from '@ddotmail/shared';
import { CircuitBreaker } from './breaker.js';
import { processMessage, type SenderDeps } from './sender.js';
import { sweepStuck } from './sweep.js';
import { createFixture, FakeProvider, seedMessage, type Fixture } from './engine.support.js';

let f: Fixture;
let clock: number;
const now = () => new Date(clock);
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

const setup = (
  provider = new FakeProvider(),
  breaker = new CircuitBreaker({ now: () => clock }),
): SenderDeps & { provider: FakeProvider } => ({
  db: f.t.admin,
  provider,
  breaker,
  now,
  random: () => 0.5,
});
const recipients = (messageId: string) =>
  f.t.admin
    .select()
    .from(schema.emailRecipients)
    .where(eq(schema.emailRecipients.messageId, messageId));
const events = (messageId: string) =>
  f.t.admin.select().from(schema.emailEvents).where(eq(schema.emailEvents.messageId, messageId));
const attempts = (messageId: string) =>
  f.t.admin
    .select()
    .from(schema.providerAttempts)
    .where(eq(schema.providerAttempts.messageId, messageId));
const message = async (id: string) =>
  (await f.t.admin.select().from(schema.emailMessages).where(eq(schema.emailMessages.id, id)))[0]!;

describe('send worker', () => {
  it('sends one grouped provider call, records state, event, attempt and completes the message', async () => {
    clock = Date.now();
    const d = setup();
    const m = await seedMessage(f.t.admin, f, { to: ['a@example.com'], cc: ['c@example.com'] });
    expect(await processMessage(d, m.messageId)).toBe('sent');
    expect(d.provider.calls).toBe(1);
    const rs = await recipients(m.messageId);
    expect(rs.map((r) => r.state)).toEqual(['sent', 'sent']);
    expect(rs.every((r) => r.providerMessageId && r.attemptCount === 1)).toBe(true);
    expect((await events(m.messageId)).map((e) => e.type)).toEqual(['sent', 'sent']);
    expect((await attempts(m.messageId)).every((a) => a.outcome === 'ok' && a.finishedAt)).toBe(
      true,
    );
    expect((await message(m.messageId)).status).toBe('completed');
    expect(await processMessage(d, m.messageId)).toBe('nothing_due');
    expect(d.provider.calls).toBe(1);
  });

  it('defers on transient errors with backoff, then succeeds when the clock reaches the retry time', async () => {
    clock = Date.now();
    const d = setup();
    d.provider.script = [{ outcome: 'transient', code: 'http_500', httpStatus: 500 }];
    const m = await seedMessage(f.t.admin, f);
    expect(await processMessage(d, m.messageId)).toBe('deferred');
    let [r] = await recipients(m.messageId);
    expect(r).toMatchObject({ state: 'deferred', attemptCount: 1 });
    expect(r!.nextAttemptAt!.getTime()).toBe(clock + 30_000);
    expect((await message(m.messageId)).status).toBe('processing');

    clock += 29_000;
    expect(await processMessage(d, m.messageId)).toBe('nothing_due');
    clock += 1_000;
    expect(await processMessage(d, m.messageId)).toBe('sent');
    [r] = await recipients(m.messageId);
    expect(r).toMatchObject({ state: 'sent', attemptCount: 2 });
    expect((await events(m.messageId)).map((e) => e.type)).toEqual(['deferred', 'sent']);
    expect(d.provider.ledger.size).toBe(1);
  });

  it('honours Retry-After as a floor', async () => {
    clock = Date.now();
    const d = setup();
    d.provider.script = [
      { outcome: 'transient', code: 'rate_limit_exceeded', httpStatus: 429, retryAfterMs: 600_000 },
    ];
    const m = await seedMessage(f.t.admin, f);
    await processMessage(d, m.messageId);
    const [r] = await recipients(m.messageId);
    expect(r!.nextAttemptAt!.getTime()).toBe(clock + 600_000);
  });

  it('fails permanently without retrying', async () => {
    clock = Date.now();
    const d = setup();
    d.provider.script = [{ outcome: 'permanent', code: 'validation_error', httpStatus: 422 }];
    const m = await seedMessage(f.t.admin, f);
    expect(await processMessage(d, m.messageId)).toBe('failed');
    expect((await recipients(m.messageId))[0]).toMatchObject({
      state: 'failed',
      nextAttemptAt: null,
    });
    expect((await message(m.messageId)).status).toBe('failed');
    const [e] = await events(m.messageId);
    expect(e).toMatchObject({ type: 'failed', payload: { reason: 'validation_error' } });
  });

  it('gives up after the maximum number of attempts', async () => {
    clock = Date.now();
    const d = setup();
    d.provider.default = { outcome: 'transient', code: 'http_503', httpStatus: 503 };
    const m = await seedMessage(f.t.admin, f);
    let last = '';
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
      last = await processMessage(d, m.messageId);
      clock += 5 * 3_600_000; // always past the next retry time
      if (last === 'failed') break;
    }
    expect(last).toBe('failed');
    expect(d.provider.calls).toBe(MAX_ATTEMPTS);
    const [r] = await recipients(m.messageId);
    expect(r).toMatchObject({ state: 'failed', attemptCount: MAX_ATTEMPTS });
    expect((await events(m.messageId)).at(-1)).toMatchObject({ type: 'failed' });
  });

  it('open circuit: provider is not called and the attempt is not consumed', async () => {
    clock = Date.now();
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      cooldownMs: 60_000,
      now: () => clock,
    });
    const d = setup(new FakeProvider(), breaker);
    d.provider.script = [{ outcome: 'transient', code: 'http_500' }];
    const m1 = await seedMessage(f.t.admin, f);
    await processMessage(d, m1.messageId); // trips the breaker
    expect(breaker.state).toBe('open');
    const m2 = await seedMessage(f.t.admin, f);
    expect(await processMessage(d, m2.messageId)).toBe('circuit_open');
    expect(d.provider.calls).toBe(1);
    const [r] = await recipients(m2.messageId);
    expect(r).toMatchObject({ state: 'deferred', attemptCount: 0 });
    expect(r!.nextAttemptAt!.getTime()).toBe(clock + 60_000);
    expect((await attempts(m2.messageId))[0]!.outcome).toBe('circuit_open');
    clock += 60_000;
    expect(await processMessage(d, m2.messageId)).toBe('sent');
  });

  it('two workers racing on one message produce one provider call', async () => {
    clock = Date.now();
    const provider = new FakeProvider();
    provider.delayMs = 50;
    const m = await seedMessage(f.t.admin, f, { to: ['a@example.com', 'b@example.com'] });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => processMessage(setup(provider), m.messageId)),
    );
    expect(results.filter((r) => r === 'sent')).toHaveLength(1);
    expect(provider.calls).toBe(1);
  });

  it('sweep recovers a recipient stuck in sending and the retry reuses the same idempotency key', async () => {
    clock = Date.now();
    const provider = new FakeProvider();
    const m = await seedMessage(f.t.admin, f);
    const crashing = setup(provider);
    crashing.fault = (point) => {
      if (point === 'after_provider') throw new Error('process died');
    };
    await expect(processMessage(crashing, m.messageId)).rejects.toThrow('process died');
    expect(provider.ledger.size).toBe(1); // provider accepted it
    expect((await recipients(m.messageId))[0]!.state).toBe('sending'); // we never recorded it

    clock += 60_000;
    expect(await sweepStuck(f.t.admin, { olderThanMs: 30_000, now })).toBe(1);
    expect((await attempts(m.messageId))[0]!.outcome).toBe('timeout');
    expect(await processMessage(setup(provider), m.messageId)).toBe('sent');
    expect(provider.ledger.size).toBe(1); // still exactly one real delivery
    expect(provider.calls).toBe(2);
    expect((await recipients(m.messageId))[0]).toMatchObject({ state: 'sent', attemptCount: 2 });
  });

  it('a message that keeps crashing workers is failed instead of looping forever', async () => {
    clock = Date.now();
    const provider = new FakeProvider();
    const m = await seedMessage(f.t.admin, f);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const d = setup(provider);
      d.fault = (p) => {
        if (p === 'before_provider') throw new Error('died');
      };
      await expect(processMessage(d, m.messageId)).rejects.toThrow('died');
      clock += 60_000;
      await sweepStuck(f.t.admin, { olderThanMs: 30_000, now });
    }
    expect((await recipients(m.messageId))[0]).toMatchObject({
      state: 'failed',
      attemptCount: MAX_ATTEMPTS,
    });
    expect((await events(m.messageId)).at(-1)).toMatchObject({
      type: 'failed',
      payload: { reason: 'worker_crash_loop' },
    });
    expect((await message(m.messageId)).status).toBe('failed');
    expect(provider.calls).toBe(0);
  });

  it('does not sweep recently claimed recipients', async () => {
    clock = Date.now();
    const m = await seedMessage(f.t.admin, f);
    const d = setup();
    d.fault = (p) => {
      if (p === 'after_claim') throw new Error('died');
    };
    await expect(processMessage(d, m.messageId)).rejects.toThrow();
    expect(await sweepStuck(f.t.admin, { olderThanMs: 300_000, now })).toBe(0);
  });

  it('applies per-recipient results: accepted (not delivered), deferred, and a synchronous hard bounce that suppresses', async () => {
    clock = Date.now();
    const d = setup();
    const m = await seedMessage(f.t.admin, f, {
      to: ['ok@direct.example', 'later@direct.example', 'gone@direct.example'],
    });
    d.provider.script = [
      {
        outcome: 'ok',
        providerMessageId: '<msg@x>',
        perRecipient: {
          'ok@direct.example': {
            outcome: 'ok',
            providerMessageId: '<msg@x>',
            smtpOutcome: 'destination_accepted',
          },
          'later@direct.example': { outcome: 'transient', code: 'smtp_451' },
          'gone@direct.example': {
            outcome: 'permanent',
            code: 'smtp_550',
            hardBounce: true,
            smtpStatus: '5.1.1',
          },
        },
      },
    ];
    expect(await processMessage(d, m.messageId)).toBe('deferred');
    const by = Object.fromEntries((await recipients(m.messageId)).map((r) => [r.address, r.state]));
    expect(by).toEqual({
      'ok@direct.example': 'sent',
      'later@direct.example': 'deferred',
      'gone@direct.example': 'failed',
    });
    const evs = await events(m.messageId);
    expect(evs.map((e) => e.type).sort()).toEqual(['deferred', 'failed', 'sent']);
    expect(evs.find((e) => e.type === 'sent')!.payload).toMatchObject({
      acceptance: 'destination_accepted',
    });
    expect(evs.find((e) => e.type === 'failed')!.payload).toMatchObject({
      bounce_type: 'permanent',
      smtp_status: '5.1.1',
    });
    const sup = await f.t.admin
      .select()
      .from(schema.suppressions)
      .where(eq(schema.suppressions.organizationId, f.orgId));
    expect(
      sup.filter((s) => s.address.endsWith('@direct.example')).map((s) => [s.address, s.reason]),
    ).toEqual([['gone@direct.example', 'hard_bounce']]);
    expect(d.provider.last?.recipientIds?.['ok@direct.example']).toBeTruthy();
  });

  it('records accepted_unknown as sent plus a durable internal diagnostic, and never retries it', async () => {
    clock = Date.now();
    const d = setup();
    const m = await seedMessage(f.t.admin, f, { to: ['amb@direct.example', 'ok2@direct.example'] });
    d.provider.script = [
      {
        outcome: 'ok',
        providerMessageId: '<msg@x>',
        perRecipient: {
          'amb@direct.example': {
            outcome: 'ok',
            providerMessageId: '<msg@x>',
            smtpOutcome: 'accepted_unknown',
            code: 'mx_unreachable_after_data',
          },
          'ok2@direct.example': {
            outcome: 'ok',
            providerMessageId: '<msg@x>',
            smtpOutcome: 'destination_accepted',
          },
        },
      },
    ];
    expect(await processMessage(d, m.messageId)).toBe('sent');
    const by = Object.fromEntries((await recipients(m.messageId)).map((r) => [r.address, r.state]));
    expect(by).toEqual({ 'amb@direct.example': 'sent', 'ok2@direct.example': 'sent' });
    const evs = await events(m.messageId);
    expect(evs.filter((e) => e.type === 'accepted_unknown')).toHaveLength(1);
    expect(evs.find((e) => e.type === 'accepted_unknown')!.payload).toMatchObject({
      reason: 'mx_unreachable_after_data',
    });
    expect(evs.some((e) => e.type === 'delivered')).toBe(false);
    // Nothing is due again, so no second provider call can duplicate the ambiguous recipient.
    const calls = d.provider.calls;
    expect(await processMessage(d, m.messageId)).toBe('nothing_due');
    expect(d.provider.calls).toBe(calls);
  });
});
