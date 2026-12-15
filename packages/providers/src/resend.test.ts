import { describe, expect, it } from 'vitest';
import fixtures from './fixtures/resend.json' with { type: 'json' };
import { runAdapterContract, SAMPLE_REQUEST } from './contract.js';
import { ResendAdapter } from './resend.js';
import type { FetchLike } from './types.js';

type Fx = { status: number; headers: Record<string, string>; body: unknown };
let last: { url: string; headers: Record<string, string>; body: unknown } | undefined;

const replay =
  (fx: Fx): FetchLike =>
  async (url, init) => {
    last = { url, headers: init.headers, body: JSON.parse(init.body) };
    return {
      status: fx.status,
      headers: { get: (n) => fx.headers[n.toLowerCase()] ?? null },
      text: async () => (typeof fx.body === 'string' ? fx.body : JSON.stringify(fx.body)),
    };
  };
const adapter = (f: FetchLike, timeoutMs?: number) =>
  new ResendAdapter({ apiKey: 're_test_123', fetch: f, timeoutMs });

runAdapterContract('resend', {
  make(sc) {
    switch (sc) {
      case 'success':
        return adapter(replay(fixtures.success));
      case 'validation':
        return adapter(replay(fixtures.validation));
      case 'auth':
        return adapter(replay(fixtures.invalid_key));
      case 'rate_limited':
        return adapter(replay(fixtures.rate_limited));
      case 'server_error':
        return adapter(replay(fixtures.server_error));
      case 'garbage':
        return adapter(replay(fixtures.garbage));
      case 'network':
        return adapter(async () => {
          throw new Error('ECONNRESET SECRET-BODY');
        });
      case 'timeout':
        return adapter(
          (_u, init) =>
            new Promise((_r, reject) => {
              init.signal?.addEventListener('abort', () =>
                reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
              );
            }),
          20,
        );
    }
  },
  lastRequest: () => (last ? { headers: last.headers, body: last.body } : undefined),
});

describe('resend adapter specifics', () => {
  it('maps the request to Resend field names and auth', async () => {
    await adapter(replay(fixtures.success)).send({
      ...SAMPLE_REQUEST,
      cc: ['c@example.com'],
      replyTo: ['r@example.com'],
      tags: [{ name: 'k', value: 'v' }],
      headers: { 'X-Entity-Ref': '1' },
    });
    expect(last?.url).toBe('https://api.resend.com/emails');
    expect(last?.headers.authorization).toBe('Bearer re_test_123');
    expect(last?.body).toMatchObject({
      from: SAMPLE_REQUEST.from,
      to: ['a@example.com'],
      cc: ['c@example.com'],
      reply_to: ['r@example.com'],
      tags: [{ name: 'k', value: 'v' }],
      headers: { 'X-Entity-Ref': '1' },
    });
  });
  it('treats a 2xx without an id as transient, and concurrent-idempotency 409 as retryable', async () => {
    expect((await adapter(replay(fixtures.empty_success)).send(SAMPLE_REQUEST)).outcome).toBe(
      'transient',
    );
    expect((await adapter(replay(fixtures.concurrent)).send(SAMPLE_REQUEST)).outcome).toBe(
      'transient',
    );
    expect((await adapter(replay(fixtures.daily_quota)).send(SAMPLE_REQUEST)).outcome).toBe(
      'transient',
    );
  });
});
