import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from './breaker.js';

describe('circuit breaker (fake clock)', () => {
  const make = () => {
    let t = 1_000_000;
    const b = new CircuitBreaker({
      failureThreshold: 3,
      windowMs: 10_000,
      cooldownMs: 5_000,
      now: () => t,
    });
    return { b, advance: (ms: number) => (t += ms) };
  };
  it('opens after the threshold within the window', () => {
    const { b } = make();
    b.recordFailure();
    b.recordFailure();
    expect(b.state).toBe('closed');
    b.recordFailure();
    expect(b.state).toBe('open');
    expect(b.allow()).toBe(false);
  });
  it('ignores failures that fell out of the window', () => {
    const { b, advance } = make();
    b.recordFailure();
    b.recordFailure();
    advance(11_000);
    b.recordFailure();
    expect(b.state).toBe('closed');
  });
  it('goes half-open after the cooldown and allows exactly one probe', () => {
    const { b, advance } = make();
    for (let i = 0; i < 3; i++) b.recordFailure();
    advance(4_999);
    expect(b.allow()).toBe(false);
    advance(1);
    expect(b.state).toBe('half_open');
    expect(b.allow()).toBe(true);
    expect(b.allow()).toBe(false);
  });
  it('closes after a successful probe and re-opens after a failed one', () => {
    const { b, advance } = make();
    for (let i = 0; i < 3; i++) b.recordFailure();
    advance(5_000);
    expect(b.allow()).toBe(true);
    b.recordFailure();
    expect(b.state).toBe('open');
    advance(5_000);
    expect(b.allow()).toBe(true);
    b.recordSuccess();
    expect(b.state).toBe('closed');
    expect(b.allow()).toBe(true);
  });
});
