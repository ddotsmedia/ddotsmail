export type DomainLimiterOptions = {
  /** Messages per destination domain per minute (one process). */
  perMinute?: number;
  /** Simultaneous SMTP connections per destination domain. */
  concurrency?: number;
  /** Tighter caps for the big receivers, which throttle new IPs hardest. Keyed by recipient domain. */
  overrides?: Record<string, { perMinute?: number; concurrency?: number }>;
  now?: () => number;
};

/**
 * Per-destination-domain throttle for direct delivery: a fixed one-minute window plus a connection
 * cap. In memory: the worker runs as a single replica. A refused slot tells the caller when to retry.
 */
export class DomainLimiter {
  private readonly windows = new Map<string, { start: number; used: number }>();
  private readonly active = new Map<string, number>();

  constructor(private readonly o: DomainLimiterOptions = {}) {}

  private caps(domain: string) {
    const ov = this.o.overrides?.[domain] ?? {};
    return {
      perMinute: ov.perMinute ?? this.o.perMinute ?? 120,
      concurrency: ov.concurrency ?? this.o.concurrency ?? 3,
    };
  }

  acquire(
    domain: string,
    count = 1,
  ): { ok: true; release(): void } | { ok: false; retryAfterMs: number } {
    const now = this.o.now?.() ?? Date.now();
    const { perMinute, concurrency } = this.caps(domain);
    let w = this.windows.get(domain);
    if (!w || now - w.start >= 60_000) {
      w = { start: now, used: 0 };
      this.windows.set(domain, w);
    }
    const active = this.active.get(domain) ?? 0;
    if (active >= concurrency) return { ok: false, retryAfterMs: 15_000 };
    // A batch larger than the whole budget still goes when the window is fresh, so it can never starve.
    if (w.used > 0 && w.used + count > perMinute)
      return { ok: false, retryAfterMs: Math.max(1000, 60_000 - (now - w.start)) };
    w.used += count;
    this.active.set(domain, active + 1);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const n = (this.active.get(domain) ?? 1) - 1;
        if (n <= 0) this.active.delete(domain);
        else this.active.set(domain, n);
      },
    };
  }
}

/** Conservative defaults for a new IP at the large mailbox providers. */
export const BIG_RECEIVER_LIMITS: Record<string, { perMinute: number; concurrency: number }> = {
  'gmail.com': { perMinute: 60, concurrency: 2 },
  'googlemail.com': { perMinute: 60, concurrency: 2 },
  'outlook.com': { perMinute: 30, concurrency: 1 },
  'hotmail.com': { perMinute: 30, concurrency: 1 },
  'live.com': { perMinute: 30, concurrency: 1 },
  'yahoo.com': { perMinute: 30, concurrency: 1 },
  'icloud.com': { perMinute: 30, concurrency: 1 },
};
