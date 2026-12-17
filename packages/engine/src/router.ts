import type { ProviderAdapter, ProviderResult, ProviderSendRequest } from '@ddotmail/providers';
import { CircuitBreaker, type BreakerOptions } from './breaker.js';

/**
 * Permanent results that describe the provider account, not the message: another provider may
 * well accept the same message, so these fail over. Everything else permanent is the caller's
 * problem (bad address, bad request) and is returned as is.
 */
const ACCOUNT_LEVEL = new Set([
  'missing_api_key',
  'invalid_api_key',
  'restricted_api_key',
  'UnrecognizedClientException',
  'InvalidSignatureException',
  'AccessDeniedException',
  'AccountSuspendedException',
  'SendingPausedException',
  'smtp_auth_failed',
  'http_401',
  'http_403',
]);

/**
 * Transient results where the provider clearly did not take the message, so sending it elsewhere
 * cannot duplicate it. Timeouts, network errors, 500/502/504 and malformed 2xx are ambiguous: the
 * provider may have accepted the message and we never saw the answer.
 */
export function isDefinitelyNotAccepted(
  r: Extract<ProviderResult, { outcome: 'transient' }>,
): boolean {
  if (r.httpStatus === 429 || r.httpStatus === 503) return true;
  if (/^smtp_4\d\d$/.test(r.code)) return true;
  // Direct delivery could not open an SMTP session at all (or was throttled before connecting).
  if (['mx_unreachable', 'mx_tls_failed', 'dns_error', 'domain_rate_limited'].includes(r.code))
    return true;
  return /Throttl|TooManyRequests|LimitExceeded/.test(r.code);
}

export type FailoverEvent = {
  from: string;
  to: string | null;
  reason: string;
};

export type RouterOptions = {
  breaker?: BreakerOptions;
  /** Called when a provider is skipped or failed over; used for logs and metrics. */
  onFailover?: (e: FailoverEvent) => void;
};

/**
 * Tries providers in priority order. A provider whose circuit is open is skipped. A message is
 * moved to the next provider immediately only when the previous one definitely did not accept it;
 * for ambiguous failures the same provider is retried (its idempotency key makes that safe) until
 * its circuit opens, which is the only way an ambiguous failure leads to another provider.
 */
export class ProviderRouter implements ProviderAdapter {
  readonly name = 'router';
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(
    private readonly providers: readonly ProviderAdapter[],
    private readonly opts: RouterOptions = {},
  ) {
    if (providers.length === 0) throw new Error('ProviderRouter needs at least one provider');
    const names = new Set(providers.map((p) => p.name));
    if (names.size !== providers.length) throw new Error('provider names must be unique');
    for (const p of providers) this.breakers.set(p.name, new CircuitBreaker(opts.breaker));
  }

  breakerState(name: string) {
    return this.breakers.get(name)?.state;
  }

  async send(req: ProviderSendRequest): Promise<ProviderResult> {
    let last: ProviderResult | undefined;
    for (let i = 0; i < this.providers.length; i++) {
      const p = this.providers[i]!;
      const next = this.providers[i + 1]?.name ?? null;
      const breaker = this.breakers.get(p.name)!;
      if (!breaker.allow()) {
        this.opts.onFailover?.({ from: p.name, to: next, reason: 'circuit_open' });
        continue;
      }
      const r: ProviderResult = { ...(await p.send(req)), provider: p.name };
      if (r.outcome === 'ok') {
        breaker.recordSuccess();
        return r;
      }
      if (r.outcome === 'permanent') {
        if (!ACCOUNT_LEVEL.has(r.code)) {
          breaker.recordSuccess(); // the provider answered normally; the message was the problem
          return r;
        }
        breaker.recordFailure();
        this.opts.onFailover?.({ from: p.name, to: next, reason: r.code });
        last = r;
        continue;
      }
      breaker.recordFailure();
      last = r;
      if (!isDefinitelyNotAccepted(r)) return r; // ambiguous: retry this provider, do not risk a duplicate
      this.opts.onFailover?.({ from: p.name, to: next, reason: r.code });
    }
    // Every provider was skipped or refused. Transient so the message waits instead of failing.
    if (last?.outcome === 'permanent')
      return {
        outcome: 'transient',
        code: `all_providers_failed:${last.code}`,
        provider: last.provider,
      };
    return last ?? { outcome: 'transient', code: 'all_providers_unavailable' };
  }
}
