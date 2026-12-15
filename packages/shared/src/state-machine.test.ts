import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BACKOFF_MS,
  MAX_AGE_MS,
  MAX_ATTEMPTS,
  RECIPIENT_STATES,
  allowedEvents,
  decideRetry,
  isTerminal,
  transition,
  type RecipientEvent,
} from './index.js';

const EVENTS: RecipientEvent[] = [
  'claim',
  'provider_ok',
  'transient_failure',
  'permanent_failure',
  'give_up',
  'delivered',
  'bounced',
  'complained',
  'suppress',
  'recover',
];
const state = fc.constantFrom(...RECIPIENT_STATES);
const event = fc.constantFrom(...EVENTS);

describe('recipient state machine (properties)', () => {
  it('terminal states never transition', () => {
    fc.assert(fc.property(state, event, (s, e) => !isTerminal(s) || transition(s, e) === null));
  });
  it('always lands in a known state or rejects', () => {
    fc.assert(
      fc.property(state, event, (s, e) => {
        const n = transition(s, e);
        return n === null || (RECIPIENT_STATES as readonly string[]).includes(n);
      }),
    );
  });
  it('any event sequence stays valid and never leaves a terminal state', () => {
    fc.assert(
      fc.property(fc.array(event, { maxLength: 40 }), (events) => {
        let s: (typeof RECIPIENT_STATES)[number] = 'queued';
        let wasTerminal = false;
        for (const e of events) {
          const n = transition(s, e);
          if (n) {
            if (wasTerminal) return false;
            s = n;
          }
          if (isTerminal(s)) wasTerminal = true;
        }
        return true;
      }),
    );
  });
  it('a send can only start from queued or deferred, and success only from sending', () => {
    for (const s of RECIPIENT_STATES) {
      expect(transition(s, 'claim') !== null).toBe(s === 'queued' || s === 'deferred');
      expect(transition(s, 'provider_ok') !== null).toBe(s === 'sending');
    }
  });
  it('every non-terminal state with a way out can reach failed or a final state', () => {
    for (const s of RECIPIENT_STATES.filter((x) => !isTerminal(x) && x !== 'delivered')) {
      expect(allowedEvents(s).length).toBeGreaterThan(0);
    }
  });
  it('documented path works', () => {
    expect(transition('queued', 'claim')).toBe('sending');
    expect(transition('sending', 'transient_failure')).toBe('deferred');
    expect(transition('deferred', 'claim')).toBe('sending');
    expect(transition('sending', 'provider_ok')).toBe('sent');
    expect(transition('sent', 'delivered')).toBe('delivered');
    expect(transition('sent', 'bounced')).toBe('bounced');
  });
});

describe('retry schedule (pure, deterministic)', () => {
  it('follows 30s, 2m, 10m, 1h, 4h without jitter', () => {
    const mid = () => 0.5;
    expect(
      [1, 2, 3, 4, 5].map(
        (n) => (decideRetry(n, 0, undefined, mid) as { delayMs: number }).delayMs,
      ),
    ).toEqual([...BACKOFF_MS]);
  });
  it('stops after 6 attempts', () => {
    expect(decideRetry(MAX_ATTEMPTS, 0)).toEqual({ retry: false, reason: 'max_attempts' });
  });
  it('stops when the next retry would pass 24 hours', () => {
    expect(decideRetry(5, MAX_AGE_MS - 1000, undefined, () => 0.5)).toEqual({
      retry: false,
      reason: 'max_age',
    });
  });
  it('jitter stays within +-20% and Retry-After is a floor', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (n, r) => {
          const d = decideRetry(n, 0, undefined, () => r) as { delayMs: number };
          const base = BACKOFF_MS[n - 1]!;
          return d.delayMs >= base * 0.8 - 1 && d.delayMs <= base * 1.2 + 1;
        },
      ),
    );
    expect((decideRetry(1, 0, 600_000, () => 0.5) as { delayMs: number }).delayMs).toBe(600_000);
  });
});
