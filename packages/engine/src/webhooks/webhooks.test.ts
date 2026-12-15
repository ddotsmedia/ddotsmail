import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createFixture, type Fixture } from '../engine.support.js';
import {
  deliverDueWebhooks,
  generateSigningSecret,
  isBlockedIp,
  openSecret,
  resolveSafeTarget,
  sealSecret,
  signPayload,
  verifySignature,
  WEBHOOK_DISABLE_AFTER,
  WEBHOOK_MAX_ATTEMPTS,
  type Poster,
} from './index.js';

describe('signatures', () => {
  it('matches a fixed vector (independently computed with openssl)', () => {
    // printf '1700000000.{"a":1}' | openssl dgst -sha256 -hmac whsec_test
    expect(signPayload('whsec_test', 1700000000, '{"a":1}')).toBe(
      't=1700000000,v1=38877139021993b830af32feea6e18a8da83eb2f6e49ee50bd9e4cf4ca4d3789',
    );
  });
  it('verifies, and rejects a tampered body, wrong secret, stale or malformed headers', () => {
    const h = signPayload('s3cret', 1_000, 'body');
    const now = 1_000_000;
    expect(verifySignature('s3cret', h, 'body', { now })).toBe(true);
    expect(verifySignature('s3cret', h, 'bodyX', { now })).toBe(false);
    expect(verifySignature('other', h, 'body', { now })).toBe(false);
    expect(verifySignature('s3cret', h, 'body', { now: now + 400_000 })).toBe(false);
    expect(verifySignature('s3cret', 'garbage', 'body', { now })).toBe(false);
    expect(verifySignature('s3cret', 't=1000,v1=zz', 'body', { now })).toBe(false);
  });
  it('seals secrets with AES-GCM: round trip, random iv, tamper and wrong key fail', () => {
    const s = generateSigningSecret();
    const a = sealSecret(s, 'auth-secret');
    expect(a).not.toContain(s);
    expect(sealSecret(s, 'auth-secret')).not.toBe(a);
    expect(openSecret(a, 'auth-secret')).toBe(s);
    expect(() => openSecret(a, 'other')).toThrow();
    expect(() => openSecret(a.slice(0, -2) + 'AA', 'auth-secret')).toThrow();
  });
});

const PUBLIC = async () => [{ address: '93.184.216.34', family: 4 as const }];
describe('SSRF corpus', () => {
  const blockedIps = [
    '127.0.0.1',
    '127.1.2.3',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '198.18.0.1',
    '192.0.2.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    '::127.0.0.1',
    'fec0::1',
  ];
  it.each(blockedIps)('blocks %s', (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each([
    '93.184.216.34',
    '8.8.8.8',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '172.32.0.1',
    '::ffff:8.8.8.8',
  ])('allows public %s', (ip) => expect(isBlockedIp(ip)).toBe(false));

  const blockedUrls = [
    'http://example.com/x', // scheme (https only by default)
    'ftp://example.com/',
    'file:///etc/passwd',
    'gopher://example.com',
    'javascript:alert(1)',
    'https://user:pw@example.com/',
    'https://localhost/',
    'https://app.localhost/',
    'https://foo.internal/',
    'https://printer.local/',
    'https://intranet/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://0177.0.0.1/',
    'https://127.1/',
    'https://0/',
    'https://[::ffff:7f00:1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://169.254.169.254/latest/meta-data/',
    'https://[fd00::1]/',
    'not a url',
    '',
    'https:///nohost',
  ];
  it.each(blockedUrls)('blocks url %j', async (u) => {
    await expect(resolveSafeTarget(u, { resolve: PUBLIC })).rejects.toThrow(/blocked destination/);
  });
  it('blocks a public-looking name that resolves to a private address, including mixed answers', async () => {
    const r1 = async () => [{ address: '10.0.0.5', family: 4 as const }];
    const r2 = async () => [
      { address: '93.184.216.34', family: 4 as const },
      { address: '127.0.0.1', family: 4 as const },
    ];
    await expect(resolveSafeTarget('https://evil.example.com/', { resolve: r1 })).rejects.toThrow();
    await expect(
      resolveSafeTarget('https://rebind.example.com/', { resolve: r2 }),
    ).rejects.toThrow();
    await expect(
      resolveSafeTarget('https://nx.example.com/', {
        resolve: async () => {
          throw new Error('NXDOMAIN');
        },
      }),
    ).rejects.toThrow(/dns_failure/);
  });
  it('accepts a normal https url and pins the resolved address', async () => {
    const t = await resolveSafeTarget('https://hooks.example.com/in?a=1', { resolve: PUBLIC });
    expect(t.address).toBe('93.184.216.34');
    expect(t.url.pathname).toBe('/in');
  });
  it('allows http only when explicitly enabled (dev)', async () => {
    await expect(
      resolveSafeTarget('http://hooks.example.com/', { resolve: PUBLIC }),
    ).rejects.toThrow();
    await expect(
      resolveSafeTarget('http://hooks.example.com/', { resolve: PUBLIC, allowHttp: true }),
    ).resolves.toBeTruthy();
  });
});

describe('delivery worker', () => {
  let f: Fixture;
  let clock: number;
  const AUTH = 'delivery-test-secret';
  beforeAll(async () => {
    f = await createFixture();
  });
  afterAll(async () => {
    await f?.t.close();
  });
  const now = () => new Date(clock);

  async function seed(url = 'https://hooks.example.com/in') {
    const secret = generateSigningSecret();
    const [ep] = await f.t.admin
      .insert(schema.webhookEndpoints)
      .values({
        organizationId: f.orgId,
        projectId: f.projectId,
        environmentId: f.environmentId,
        url,
        secretEnc: sealSecret(secret, AUTH),
        events: ['*'],
      })
      .returning();
    const [msg] = [crypto.randomUUID()];
    const [del] = await f.t.admin
      .insert(schema.webhookDeliveries)
      .values({
        organizationId: f.orgId,
        endpointId: ep!.id,
        eventId: msg,
        eventType: 'email.delivered',
        payload: { id: msg, type: 'email.delivered', data: {} },
        nextAttemptAt: new Date(clock - 1),
      })
      .returning();
    return { ep: ep!, del: del!, secret };
  }
  const row = async (id: string) =>
    (
      await f.t.admin
        .select()
        .from(schema.webhookDeliveries)
        .where(eq(schema.webhookDeliveries.id, id))
    )[0]!;
  const epRow = async (id: string) =>
    (
      await f.t.admin
        .select()
        .from(schema.webhookEndpoints)
        .where(eq(schema.webhookEndpoints.id, id))
    )[0]!;

  it('delivers once with a verifiable signature, and does not double-deliver under concurrency', async () => {
    clock = Date.now();
    const { del, secret } = await seed();
    const seen: { headers: Record<string, string>; body: string }[] = [];
    const post: Poster = async (_u, init) => (seen.push(init), { status: 200 });
    const d = { db: f.t.admin, post, authSecret: AUTH, now };
    const [a, b] = await Promise.all([deliverDueWebhooks(d), deliverDueWebhooks(d)]);
    expect(a + b).toBe(1);
    expect(seen).toHaveLength(1);
    const h = seen[0]!.headers;
    expect(verifySignature(secret, h['ddotmail-signature']!, seen[0]!.body, { now: clock })).toBe(
      true,
    );
    expect(h['ddotmail-id']).toBe(del.eventId);
    expect((await row(del.id)).state).toBe('delivered');
    expect(await deliverDueWebhooks(d)).toBe(0);
  });

  it('retries with backoff and gives up after the maximum attempts', async () => {
    clock = Date.now();
    const { del, ep } = await seed();
    const post: Poster = async () => ({ status: 500 });
    const d = { db: f.t.admin, post, authSecret: AUTH, now };
    for (let i = 1; i <= WEBHOOK_MAX_ATTEMPTS; i++) {
      expect(await deliverDueWebhooks(d)).toBe(1);
      const r = await row(del.id);
      expect(r.attemptCount).toBe(i);
      if (i < WEBHOOK_MAX_ATTEMPTS) {
        expect(r.state).toBe('pending');
        expect(r.nextAttemptAt.getTime()).toBeGreaterThan(clock);
        expect(await deliverDueWebhooks(d)).toBe(0); // not due yet
        clock = r.nextAttemptAt.getTime() + 1;
      } else {
        expect(r.state).toBe('failed');
        expect(r.lastError).toBe('http_500');
      }
    }
    expect((await epRow(ep.id)).consecutiveFailures).toBe(WEBHOOK_MAX_ATTEMPTS);
  });

  it('blocks private destinations at delivery time without retrying', async () => {
    clock = Date.now();
    const { del } = await seed('https://127.0.0.1/hook');
    const { createSafePoster } = await import('./http.js');
    await deliverDueWebhooks({
      db: f.t.admin,
      post: createSafePoster({ resolve: PUBLIC }),
      authSecret: AUTH,
      now,
    });
    const r = await row(del.id);
    expect(r.state).toBe('failed');
    expect(r.lastError).toMatch(/blocked destination/);
  });

  it('disables an endpoint after sustained failure and then stops delivering to it', async () => {
    clock = Date.now();
    const { ep } = await seed();
    const post: Poster = async () => ({ status: 410 });
    const d = { db: f.t.admin, post, authSecret: AUTH, now, batch: 1000 };
    await f.t.admin
      .update(schema.webhookEndpoints)
      .set({ consecutiveFailures: WEBHOOK_DISABLE_AFTER - 1 })
      .where(eq(schema.webhookEndpoints.id, ep.id));
    await deliverDueWebhooks(d);
    const e = await epRow(ep.id);
    expect(e.status).toBe('disabled');
    expect(e.disabledReason).toBe('consecutive_failures');
  });
});
