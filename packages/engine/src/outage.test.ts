import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { CircuitBreaker } from './breaker.js';
import { createFixture, FakeProvider, seedMessage, type Fixture } from './engine.support.js';
import { findPossibleDuplicates } from './reconcile.js';
import { ProviderRouter } from './router.js';
import { processMessage } from './sender.js';

let f: Fixture;
let clock = Date.now();
const now = () => new Date(clock);
beforeAll(async () => {
  f = await createFixture();
});
afterAll(async () => {
  await f?.t.close();
});

const rig = () => {
  const a = new FakeProvider('primary');
  const b = new FakeProvider('secondary');
  const router = new ProviderRouter([a, b], {
    breaker: {
      failureThreshold: 3,
      windowMs: 100 * 24 * 3_600_000,
      cooldownMs: 100 * 24 * 3_600_000,
      now: () => clock,
    },
  });
  // The sender's own breaker must be less eager than the router's, or it would stop calls first.
  const breaker = new CircuitBreaker({ failureThreshold: 8, now: () => clock });
  return {
    a,
    b,
    router,
    deps: { db: f.t.admin, provider: router, breaker, now, random: () => 0.5 },
  };
};
/** Drives a message until it is sent, advancing the fake clock past each backoff. */
async function drive(deps: ReturnType<typeof rig>['deps'], messageId: string) {
  for (let i = 0; i < 30; i++) {
    const out = await processMessage(deps, messageId);
    if (out === 'sent') return i + 1;
    clock += 5 * 3_600_000; // past any backoff step
  }
  throw new Error('message never sent');
}
const states = async (messageId: string) =>
  (
    await f.t.admin
      .select()
      .from(schema.emailRecipients)
      .where(eq(schema.emailRecipients.messageId, messageId))
  ).map((r) => r.state);

describe('provider outage simulation', () => {
  it('rate-limited primary: every message goes out once, via the secondary', async () => {
    const { a, b, deps } = rig();
    a.default = { outcome: 'transient', code: 'rate_limited', httpStatus: 429, retryAfterMs: 1000 };
    const ids: string[] = [];
    for (let i = 0; i < 6; i++)
      ids.push((await seedMessage(f.t.admin, f, { to: [`r${i}@example.com`] })).messageId);
    for (const id of ids) await drive(deps, id);
    expect(b.ledger.size).toBe(6);
    expect(a.ledger.size).toBe(0);
    for (const id of ids) expect(await states(id)).toEqual(['sent']);
    // The attempt log names the provider that really took the message.
    const atts = await f.t.admin.select().from(schema.providerAttempts);
    const ok = atts.filter((x) => x.outcome === 'ok' && ids.includes(x.messageId));
    expect(ok).toHaveLength(6);
    expect(new Set(ok.map((x) => x.provider))).toEqual(new Set(['secondary']));
    expect(await findPossibleDuplicates(f.t.admin)).toEqual([]);
  });

  it('hard outage (connection errors): retries stay on the primary until its circuit opens, then the secondary takes over, no duplicates', async () => {
    const { a, b, router, deps } = rig();
    a.default = { outcome: 'transient', code: 'network_error' }; // nothing was accepted
    const ids: string[] = [];
    for (let i = 0; i < 8; i++)
      ids.push((await seedMessage(f.t.admin, f, { to: [`h${i}@example.com`] })).messageId);
    for (const id of ids) await drive(deps, id);
    expect(router.breakerState('primary')).toBe('open');
    expect(a.ledger.size).toBe(0);
    expect(b.ledger.size).toBe(8);
    expect(new Set([...b.ledger.keys()]).size).toBe(8); // one delivery per message
    for (const id of ids) expect(await states(id)).toEqual(['sent']);
  });

  it('a lost answer from the primary is retried on the primary (idempotent), never duplicated', async () => {
    const { a, b, deps } = rig();
    a.acceptThenTimeout = 1;
    const { messageId } = await seedMessage(f.t.admin, f, { to: ['lost@example.com'] });
    await drive(deps, messageId);
    expect(a.ledger.size).toBe(1); // same key on the retry: provider dedupes
    expect(b.calls).toBe(0);
    expect(
      await findPossibleDuplicates(f.t.admin, { since: new Date(clock - 3600_000 * 24) }),
    ).not.toContainEqual(expect.objectContaining({ messageId }));
  });

  it('flags the one real duplicate risk: primary accepted but timed out repeatedly, then the secondary accepted', async () => {
    const { a, b, deps } = rig();
    a.acceptThenTimeout = 10; // accepts every send, always loses the answer
    const { messageId } = await seedMessage(f.t.admin, f, { to: ['dup@example.com'] });
    await drive(deps, messageId);
    expect(a.ledger.size).toBe(1);
    expect(b.ledger.size).toBe(1); // the failover happened after the circuit opened
    const dups = await findPossibleDuplicates(f.t.admin);
    expect(dups.filter((d) => d.messageId === messageId)).toEqual([
      expect.objectContaining({ ambiguousProvider: 'primary', acceptedBy: 'secondary' }),
    ]);
  });
});
