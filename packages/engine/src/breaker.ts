export type BreakerState = 'closed' | 'open' | 'half_open';

export type BreakerOptions = {
  failureThreshold?: number;
  /** Failures older than this no longer count. */
  windowMs?: number;
  /** How long to stay open before letting one probe through. */
  cooldownMs?: number;
  now?: () => number;
};

/** Per-provider circuit breaker. All time comes from `now` so tests use a fake clock. */
export class CircuitBreaker {
  private failures: number[] = [];
  private openedAt: number | null = null;
  private probing = false;
  private readonly threshold: number;
  private readonly windowMs: number;
  readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(o: BreakerOptions = {}) {
    this.threshold = o.failureThreshold ?? 5;
    this.windowMs = o.windowMs ?? 60_000;
    this.cooldownMs = o.cooldownMs ?? 30_000;
    this.now = o.now ?? Date.now;
  }

  get state(): BreakerState {
    if (this.openedAt === null) return 'closed';
    return this.now() - this.openedAt >= this.cooldownMs ? 'half_open' : 'open';
  }

  /** True when a call may go to the provider. In half-open exactly one probe is allowed at a time. */
  allow(): boolean {
    const s = this.state;
    if (s === 'closed') return true;
    if (s === 'open') return false;
    if (this.probing) return false;
    this.probing = true;
    return true;
  }

  recordSuccess(): void {
    this.failures = [];
    this.openedAt = null;
    this.probing = false;
  }

  recordFailure(): void {
    const t = this.now();
    if (this.openedAt !== null) {
      // Failed probe (or late failure): restart the cooldown.
      this.openedAt = t;
      this.probing = false;
      return;
    }
    this.failures = this.failures.filter((f) => t - f < this.windowMs);
    this.failures.push(t);
    if (this.failures.length >= this.threshold) this.openedAt = t;
  }
}
