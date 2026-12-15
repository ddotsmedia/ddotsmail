import { describe, expect, it } from 'vitest';
import type { ProviderAdapter, ProviderResult, ProviderSendRequest } from './types.js';

export const SAMPLE_REQUEST: ProviderSendRequest = {
  from: 'Acme <hello@acme.dev>',
  to: ['a@example.com'],
  subject: 'Hello',
  html: '<p>Hi</p>',
  idempotencyKey: 'msg_1:group_1',
};

/** How a test drives an adapter into each situation. Each adapter's test file supplies these. */
export type ContractScenarios = {
  make(
    scenario:
      | 'success'
      | 'validation'
      | 'auth'
      | 'rate_limited'
      | 'server_error'
      | 'network'
      | 'timeout'
      | 'garbage',
  ): ProviderAdapter;
  /** Optional: returns the last request the fake provider saw. */
  lastRequest?(): { headers: Record<string, string>; body: unknown } | undefined;
};

/** Provider-agnostic contract: every adapter (Resend, SES, SMTP...) must pass the same checks. */
export function runAdapterContract(name: string, s: ContractScenarios): void {
  describe(`${name} adapter contract`, () => {
    const expectOutcome = async (
      sc: Parameters<ContractScenarios['make']>[0],
      want: ProviderResult['outcome'],
    ) => {
      const r = await s.make(sc).send(SAMPLE_REQUEST);
      expect(r.outcome, sc).toBe(want);
      return r;
    };

    it('returns the provider message id on success', async () => {
      const r = await expectOutcome('success', 'ok');
      expect(r.outcome === 'ok' && r.providerMessageId.length > 0).toBe(true);
    });
    it('classifies caller errors as permanent', async () => {
      await expectOutcome('validation', 'permanent');
      await expectOutcome('auth', 'permanent');
    });
    it('classifies rate limits, 5xx, network failures and timeouts as transient', async () => {
      const r = await expectOutcome('rate_limited', 'transient');
      expect(r.outcome === 'transient' && r.retryAfterMs).toBeTruthy();
      await expectOutcome('server_error', 'transient');
      await expectOutcome('network', 'transient');
      const t = await expectOutcome('timeout', 'transient');
      expect(t.outcome === 'transient' && t.code).toBe('timeout');
    });
    it('treats an unparseable response as transient, never as success', async () => {
      await expectOutcome('garbage', 'transient');
    });
    it('never leaks the request body or credentials in the result', async () => {
      for (const sc of ['validation', 'auth', 'server_error', 'network'] as const) {
        const r = await s.make(sc).send({ ...SAMPLE_REQUEST, html: '<p>SECRET-BODY</p>' });
        const text = JSON.stringify(r);
        expect(text).not.toContain('SECRET-BODY');
        expect(text).not.toMatch(/Bearer|re_[A-Za-z0-9]/);
      }
    });
    it('sends the idempotency key to the provider', async () => {
      s.make('success');
      await s.make('success').send(SAMPLE_REQUEST);
      const seen = s.lastRequest?.();
      if (seen)
        expect(Object.values(seen.headers).join('|')).toContain(SAMPLE_REQUEST.idempotencyKey);
    });
  });
}
