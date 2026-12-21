import { describe, expect, it } from 'vitest';
import { DdotMail, DdotMailError, type FetchFn } from './index.js';

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
const scripted = (
  replies: { status: number; body?: unknown; headers?: Record<string, string> }[],
) => {
  const calls: Call[] = [];
  const fetch: FetchFn = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = replies.shift() ?? { status: 200, body: { data: {} } };
    return {
      status: r.status,
      headers: { get: (n) => r.headers?.[n.toLowerCase()] ?? null },
      text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)),
    };
  };
  return { calls, fetch };
};
const client = (f: FetchFn) =>
  new DdotMail('ddm_test_key', { fetch: f, baseUrl: 'http://x/', maxRetries: 2 });

describe('node sdk', () => {
  it('sends with bearer auth, JSON body and an auto idempotency key', async () => {
    const s = scripted([
      { status: 202, body: { data: { id: 'm1', status: 'accepted', recipients: [] } } },
    ]);
    const r = await client(s.fetch).emails.send({
      from: 'a@b.dev',
      to: ['c@d.com'],
      subject: 's',
      text: 't',
    });
    expect(r.id).toBe('m1');
    expect(s.calls[0]!.url).toBe('http://x/v1/emails');
    expect(s.calls[0]!.headers.authorization).toBe('Bearer ddm_test_key');
    expect(s.calls[0]!.headers['idempotency-key']).toMatch(/[0-9a-f-]{36}/);
  });

  it('retries a send with the SAME idempotency key on 503 and on network errors', async () => {
    const s = scripted([{ status: 503 }, { status: 202, body: { data: { id: 'm2' } } }]);
    await client(s.fetch).emails.send(
      { from: 'a@b.dev', to: ['c@d.com'], text: 't' },
      { idempotencyKey: 'k1' },
    );
    expect(s.calls.map((c) => c.headers['idempotency-key'])).toEqual(['k1', 'k1']);
    let n = 0;
    const flaky: FetchFn = async () => {
      if (n++ === 0) throw new Error('ECONNRESET');
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => '{"data":{"ok":true}}',
      };
    };
    expect(await client(flaky).whoami()).toEqual({ ok: true });
  });

  it('does not retry non-idempotent creates', async () => {
    const s = scripted([{ status: 500 }, { status: 200 }]);
    await expect(client(s.fetch).domains.create('acme.dev')).rejects.toMatchObject({ status: 500 });
    expect(s.calls).toHaveLength(1);
  });

  it('does not retry client errors and exposes status, code and body', async () => {
    const s = scripted([{ status: 422, body: { code: 'validation_error', message: 'bad from' } }]);
    const e = await client(s.fetch)
      .emails.send({ from: 'x', to: [], text: 't' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DdotMailError);
    expect(e).toMatchObject({ status: 422, code: 'validation_error', message: 'bad from' });
    expect(s.calls).toHaveLength(1);
  });

  it('honours Retry-After on 429 and gives up after maxRetries', async () => {
    const s = scripted([
      { status: 429, headers: { 'retry-after': '0' } },
      { status: 429 },
      { status: 429 },
    ]);
    await expect(client(s.fetch).emails.list()).rejects.toMatchObject({ status: 429 });
    expect(s.calls).toHaveLength(3);
  });

  it('builds query strings and encodes path ids', async () => {
    const s = scripted([
      { status: 200, body: { data: [], next_cursor: null } },
      { status: 200, body: { data: {} } },
    ]);
    const c = client(s.fetch);
    await c.emails.list({ limit: 5, cursor: 'a b' });
    await c.emails.get('x/y');
    expect(s.calls[0]!.url).toBe('http://x/v1/emails?limit=5&cursor=a+b');
    expect(s.calls[1]!.url).toBe('http://x/v1/emails/x%2Fy');
  });

  it('requires an API key', () => {
    expect(() => new DdotMail('')).toThrow();
  });

  it('never retries verification calls (a retry could send a second email)', async () => {
    const s = scripted([
      { status: 503, body: {} },
      { status: 202, body: { data: { id: 'v' } } },
    ]);
    await expect(
      client(s.fetch).verifications.start({ from: 'a@b.dev', to: 'c@d.com' }),
    ).rejects.toBeInstanceOf(DdotMailError);
    expect(s.calls).toHaveLength(1);
    const ok = scripted([{ status: 200, body: { data: { verified: true } } }]);
    await client(ok.fetch).verifications.verify({ token: 't' });
    expect(ok.calls[0]!.url).toBe('http://x/v1/verifications/verify');
  });
});
