/** Failed-login throttle with exponential lockout, per key (an IP or a username). In memory: one instance per gateway process. */
export class AuthThrottle {
  private readonly state = new Map<string, { fails: number; lockedUntil: number }>();
  constructor(
    private readonly opts: {
      freeAttempts?: number;
      baseMs?: number;
      maxMs?: number;
      now?: () => number;
    } = {},
  ) {}
  private now() {
    return this.opts.now?.() ?? Date.now();
  }
  /** Milliseconds the key is still locked out for (0 = allowed). */
  lockedFor(key: string): number {
    const s = this.state.get(key);
    return s ? Math.max(0, s.lockedUntil - this.now()) : 0;
  }
  fail(key: string): void {
    const s = this.state.get(key) ?? { fails: 0, lockedUntil: 0 };
    s.fails++;
    const over = s.fails - (this.opts.freeAttempts ?? 5);
    if (over >= 0)
      s.lockedUntil =
        this.now() +
        Math.min((this.opts.baseMs ?? 1000) * 2 ** over, this.opts.maxMs ?? 15 * 60_000);
    this.state.set(key, s);
    if (this.state.size > 10_000) this.prune();
  }
  success(key: string): void {
    this.state.delete(key);
  }
  private prune() {
    const t = this.now();
    for (const [k, v] of this.state) if (v.lockedUntil < t) this.state.delete(k);
  }
}
