import { describe, expect, it } from 'vitest';
import { runAdapterContract, SAMPLE_REQUEST } from './contract.js';
import { hangingFetch, replayFetch, throwingFetch, type Fx, type Seen } from './replay.js';
import { SendGridAdapter } from './sendgrid.js';
import type { FetchLike } from './types.js';

// Synthetic fixtures shaped like SendGrid's documented v3 responses (live check is a manual item).
const fx: Record<string, Fx> = {
  success: { status: 202, headers: { 'x-message-id': 'sg_abc123' } },
  validation: { status: 400, body: { errors: [{ message: 'bad', field: 'from.email' }] } },
  auth: {
    status: 401,
    body: { errors: [{ message: 'The provided authorization grant is invalid' }] },
  },
  rate_limited: {
    status: 429,
    headers: { 'retry-after': '3' },
    body: { errors: [{ message: 'too many' }] },
  },
  server_error: { status: 503, body: 'unavailable' },
  garbage: { status: 202, body: '<html>' },
};
const seen: { last?: Seen } = {};
const adapter = (f: FetchLike, timeoutMs?: number) =>
  new SendGridAdapter({ apiKey: 'SG.test_key', fetch: f, timeoutMs });

runAdapterContract('sendgrid', {
  make(sc) {
    if (sc === 'network') return adapter(throwingFetch);
    if (sc === 'timeout') return adapter(hangingFetch, 20);
    return adapter(replayFetch(fx[sc]!, seen));
  },
  lastRequest: () => (seen.last ? { headers: seen.last.headers, body: seen.last.body } : undefined),
});

describe('sendgrid adapter specifics', () => {
  it('maps the request to personalizations and parses display names', async () => {
    await adapter(replayFetch(fx.success!, seen)).send({
      ...SAMPLE_REQUEST,
      text: 'hi',
      cc: ['c@example.com'],
      replyTo: ['R <r@example.com>'],
    });
    expect(seen.last?.url).toBe('https://api.sendgrid.com/v3/mail/send');
    expect(seen.last?.headers.authorization).toBe('Bearer SG.test_key');
    const b = JSON.parse(seen.last!.body);
    expect(b.from).toEqual({ email: 'hello@acme.dev', name: 'Acme' });
    expect(b.personalizations[0].to).toEqual([{ email: 'a@example.com' }]);
    expect(b.personalizations[0].cc).toEqual([{ email: 'c@example.com' }]);
    expect(b.reply_to_list).toEqual([{ email: 'r@example.com', name: 'R' }]);
    expect(b.content.map((c: { type: string }) => c.type)).toEqual(['text/plain', 'text/html']);
    expect(b.custom_args.idempotency_key).toBe(SAMPLE_REQUEST.idempotencyKey);
  });
  it('treats a 202 without a message id as transient', async () => {
    const r = await adapter(replayFetch({ status: 202 }, seen)).send(SAMPLE_REQUEST);
    expect(r.outcome).toBe('transient');
  });
});
