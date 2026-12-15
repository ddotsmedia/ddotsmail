import { describe, expect, it } from 'vitest';
import type { ProviderResult } from '@ddotmail/providers';
import { FakeProvider } from './engine.support.js';
import { ProviderRouter } from './router.js';

const REQ = {
  from: 'a@acme.dev',
  to: ['t@example.com'],
  subject: 's',
  text: 't',
  idempotencyKey: 'msg-1',
};
const t = (code: string, httpStatus?: number): ProviderResult => ({
  outcome: 'transient',
  code,
  httpStatus,
});
let clock = 0;
const mk = () => {
  const a = new FakeProvider('a');
  const b = new FakeProvider('b');
  const events: string[] = [];
  const r = new ProviderRouter([a, b], {
    breaker: { failureThreshold: 3, cooldownMs: 1000, now: () => clock },
    onFailover: (e) => events.push(`${e.from}>${e.to}:${e.reason}`),
  });
  return { a, b, r, events };
};

describe('provider router', () => {
  it('uses the first provider and tags the result with its name', async () => {
    const { a, b, r } = mk();
    expect(await r.send(REQ)).toMatchObject({ outcome: 'ok', provider: 'a' });
    expect(b.calls).toBe(0);
    expect(a.calls).toBe(1);
  });

  it('fails over at once when the first provider definitely did not accept (429, 503, throttling)', async () => {
    for (const first of [t('rate_limited', 429), t('x', 503), t('TooManyRequestsException')]) {
      const { a, b, r, events } = mk();
      a.script = [first];
      expect(await r.send(REQ)).toMatchObject({ outcome: 'ok', provider: 'b' });
      expect(b.calls).toBe(1);
      expect(events).toHaveLength(1);
    }
  });

  it('does NOT fail over on an ambiguous failure (a timeout may have been accepted)', async () => {
    for (const first of [
      t('timeout'),
      t('network_error'),
      t('x', 500),
      t('malformed_response', 200),
    ]) {
      const { a, b, r } = mk();
      a.script = [first];
      expect(await r.send(REQ)).toMatchObject({ outcome: 'transient', provider: 'a' });
      expect(b.calls).toBe(0);
    }
  });

  it('returns caller errors as they are without trying another provider', async () => {
    const { a, b, r } = mk();
    a.script = [{ outcome: 'permanent', code: 'invalid_to_address', httpStatus: 422 }];
    expect(await r.send(REQ)).toMatchObject({ outcome: 'permanent', provider: 'a' });
    expect(b.calls).toBe(0);
  });

  it('fails over on account-level permanent errors (bad key, suspended account)', async () => {
    for (const code of ['invalid_api_key', 'AccountSuspendedException', 'smtp_auth_failed']) {
      const { a, b, r } = mk();
      a.script = [{ outcome: 'permanent', code }];
      expect(await r.send(REQ)).toMatchObject({ outcome: 'ok', provider: 'b' });
      expect(a.calls + b.calls).toBe(2);
    }
  });

  it('opens the circuit after repeated ambiguous failures, then uses the next provider, then probes again', async () => {
    const { a, b, r } = mk();
    a.default = t('network_error');
    for (let i = 0; i < 3; i++) expect((await r.send(REQ)).outcome).toBe('transient');
    expect(r.breakerState('a')).toBe('open');
    expect(await r.send(REQ)).toMatchObject({ outcome: 'ok', provider: 'b' });
    expect(a.calls).toBe(3);
    clock += 1001; // cooldown over: one probe goes to a
    a.default = 'ok';
    expect(await r.send(REQ)).toMatchObject({ outcome: 'ok', provider: 'a' });
    expect(r.breakerState('a')).toBe('closed');
    expect(b.calls).toBe(1);
  });

  it('is transient (never a permanent failure) when every provider is down', async () => {
    const { a, b, r } = mk();
    a.script = [{ outcome: 'permanent', code: 'invalid_api_key' }];
    b.script = [{ outcome: 'permanent', code: 'invalid_api_key' }];
    const res = await r.send(REQ);
    expect(res).toMatchObject({ outcome: 'transient' });
    expect(res.outcome === 'transient' && res.code).toContain('all_providers_failed');
  });

  it('rejects an empty or duplicate provider list', () => {
    expect(() => new ProviderRouter([])).toThrow();
    expect(() => new ProviderRouter([new FakeProvider('x'), new FakeProvider('x')])).toThrow();
  });
});
