import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createTestApp, type TestApp } from '../test-app.js';

const ORIGIN = 'http://localhost:4501';
const PASSWORD = 'correct horse battery staple';
let t: TestApp;

const post = (url: string, payload: unknown, cookie?: string) =>
  t.app.inject({
    method: 'POST',
    url,
    payload: payload as object,
    headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
  });
const cookieOf = (res: { headers: Record<string, unknown> }) =>
  ([] as string[])
    .concat((res.headers['set-cookie'] as string | string[] | undefined) ?? [])
    .map((c) => c.split(';')[0]!)
    .filter((c) => !c.endsWith('='))
    .join('; ');

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe('auth', () => {
  it('requires email verification before sign-in, then issues a session', async () => {
    const signUp = await post('/auth/sign-up/email', {
      name: 'Dana',
      email: 'dana@example.com',
      password: PASSWORD,
    });
    expect(signUp.statusCode).toBe(200);
    expect(t.mails.at(-1)?.to).toBe('dana@example.com');

    const early = await post('/auth/sign-in/email', {
      email: 'dana@example.com',
      password: PASSWORD,
    });
    expect(early.statusCode).toBe(403);

    const token = t.mails.at(-1)!.token;
    const verify = await t.app.inject({ method: 'GET', url: `/auth/verify-email?token=${token}` });
    expect(verify.statusCode).toBeLessThan(400);

    const ok = await post('/auth/sign-in/email', { email: 'dana@example.com', password: PASSWORD });
    expect(ok.statusCode).toBe(200);
    const cookie = cookieOf(ok);
    expect(cookie).toContain('session_token');

    const session = await t.app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie },
    });
    expect(session.json().user.email).toBe('dana@example.com');
  });

  it('rejects wrong passwords and short passwords', async () => {
    const bad = await post('/auth/sign-in/email', {
      email: 'dana@example.com',
      password: 'wrong-password-123',
    });
    expect(bad.statusCode).toBe(401);
    const short = await post('/auth/sign-up/email', {
      name: 'X',
      email: 'x@example.com',
      password: 'short',
    });
    expect(short.statusCode).toBe(400);
  });

  it('stores password as a hash and ids as uuids', async () => {
    const [acct] = await t.db.admin.select().from(schema.authAccounts);
    expect(acct?.password).toBeTruthy();
    expect(acct?.password).not.toContain(PASSWORD);
    const [u] = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'dana@example.com'));
    expect(u?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
  });

  it('enrols TOTP and then demands the second factor at sign-in', async () => {
    const login = await post('/auth/sign-in/email', {
      email: 'dana@example.com',
      password: PASSWORD,
    });
    const cookie = cookieOf(login);
    const enable = await post('/auth/two-factor/enable', { password: PASSWORD }, cookie);
    expect(enable.statusCode).toBe(200);
    const totpURI: string = enable.json().totpURI;
    const secret = new TextDecoder().decode(
      base32.decode(new URL(totpURI).searchParams.get('secret')!),
    );
    const code = await createOTP(secret).totp();
    const verified = await post('/auth/two-factor/verify-totp', { code }, cookie);
    expect(verified.statusCode).toBe(200);

    const again = await post('/auth/sign-in/email', {
      email: 'dana@example.com',
      password: PASSWORD,
    });
    expect(again.json().twoFactorRedirect).toBe(true);
    expect(cookieOf(again)).not.toContain('session_token');
    const pending = cookieOf(again);
    const second = await post(
      '/auth/two-factor/verify-totp',
      { code: await createOTP(secret).totp() },
      pending,
    );
    expect(second.statusCode).toBe(200);
    expect(cookieOf(second)).toContain('session_token');

    const [row] = await t.db.admin.select().from(schema.authTwoFactor);
    expect(row?.secret).not.toBe(secret);
  });
});
