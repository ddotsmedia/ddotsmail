/** 30 s, 2 m, 10 m, 1 h, 4 h; at most 6 attempts or 24 h since the first attempt, whichever comes first. */
export const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000, 14_400_000] as const;
export const MAX_ATTEMPTS = 6;
export const MAX_AGE_MS = 24 * 3600 * 1000;

export type RetryDecision =
  { retry: true; delayMs: number } | { retry: false; reason: 'max_attempts' | 'max_age' };

/**
 * @param attemptsMade attempts already performed including the one that just failed (>= 1)
 * @param ageMs time since the first attempt started
 * @param random 0..1, injected so tests are deterministic; jitter spreads delay by +-20%
 */
export function decideRetry(
  attemptsMade: number,
  ageMs: number,
  retryAfterMs?: number,
  random: () => number = Math.random,
): RetryDecision {
  if (attemptsMade >= MAX_ATTEMPTS) return { retry: false, reason: 'max_attempts' };
  const base = BACKOFF_MS[Math.min(attemptsMade, BACKOFF_MS.length) - 1] ?? BACKOFF_MS.at(-1)!;
  const jittered = Math.round(base * (0.8 + 0.4 * random()));
  const delayMs = Math.max(jittered, retryAfterMs ?? 0);
  if (ageMs + delayMs > MAX_AGE_MS) return { retry: false, reason: 'max_age' };
  return { retry: true, delayMs };
}
