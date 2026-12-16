import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@ddotmail/db';
import { createTestApp, type TestApp } from '../test-app.js';
import { configuredOAuth, type OAuthProviderDef } from './oauth-providers.js';

const ORIGIN = 'http://localhost:4501';
const CALLBACK = `${ORIGIN}/sign-in?mfa=1`;
const PASSWORD = 'correct horse battery staple';

type Profile = { sub: string; email: string; email_verified: boolean; name: string };
const profiles = new Map<string, Profile>();
let idp: Server;
let idpUrl: string;

/** A throwaway identity provider: the "code" it hands out is simply a key into `profiles`. */
const mockDef: OAuthProviderDef = {
  id: 'mock',
  label: 'Mock',
  build: (c) => ({
    providerId: 'mock',
    clientId: c.clientId,
    clientSecret: c.clientSecret,
    redirectURI: c.redirectURI,
    authorizationUrl: `${idpUrl}/authorize`,
    tokenUrl: `${idpUrl}/token`,
    scopes: ['openid', 'email'],
    pkce: true,
    getUserInfo: async (t) => {
      const p = profiles.get(t.accessToken ?? '');
      if (!p) return null;
      return {
        id: p.sub,
        email: p.email,
        emailVerified: p.email_verified,
        name: p.name,
      };
    },
  }),
};

let t: TestApp;
/** Browser-like cookie jar for one response: the last Set-Cookie per name wins, expired ones vanish. */
const oauthCookie = (res: { headers: Record<string, unknown> }) => {
  const jar = new Map<string, string>();
  for (const c of ([] as string[]).concat(
    (res.headers['set-cookie'] as string | string[] | undefined) ?? [],
  )) {
    const [pair = '', ...attrs] = c.split(';');
    const name = pair.slice(0, pair.indexOf('='));
    const value = pair.slice(pair.indexOf('=') + 1);
    if (!value || attrs.some((a) => a.trim().toLowerCase() === 'max-age=0')) jar.delete(name);
    else jar.set(name, value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};
const merge = (...c: string[]) => c.filter(Boolean).join('; ');
const post = (app: TestApp, url: string, payload: unknown, cookie?: string) =>
  app.app.inject({
    method: 'POST',
    url,
    payload: payload as object,
    headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
  });

function setProfile(key: string, p: Partial<Profile> & { email: string }) {
  profiles.set(key, {
    sub: `sub-${key}`,
    email_verified: true,
    name: 'Mock User',
    ...p,
  });
}

/** Runs the whole browser flow: start (state + PKCE) then the provider's redirect back. */
async function oauthSignIn(app: TestApp, key: string, existingCookie = '') {
  const start = await post(
    app,
    '/auth/sign-in/social',
    {
      provider: 'mock',
      callbackURL: CALLBACK,
      errorCallbackURL: `${ORIGIN}/sign-in`,
      disableRedirect: true,
    },
    existingCookie,
  );
  expect(start.statusCode).toBe(200);
  const url = new URL(start.json().url);
  const state = url.searchParams.get('state')!;
  const stateCookie = oauthCookie(start);
  const back = await app.app.inject({
    method: 'GET',
    url: `/auth/callback/mock?code=${key}&state=${state}`,
    headers: { cookie: merge(existingCookie, stateCookie) },
  });
  return { start, url, state, stateCookie, back, cookie: oauthCookie(back) };
}

beforeAll(async () => {
  idp = createServer((req, res) => {
    if (req.url?.startsWith('/token')) {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const p = new URLSearchParams(body);
        res.setHeader('content-type', 'application/json');
        // PKCE: the verifier must be sent with the code.
        if (!p.get('code_verifier')) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        res.end(JSON.stringify({ access_token: p.get('code'), token_type: 'bearer' }));
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => idp.listen(0, '127.0.0.1', r));
  idpUrl = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  const oauth = configuredOAuth(
    { MOCK_CLIENT_ID: 'cid', MOCK_CLIENT_SECRET: 'csecret' },
    'http://localhost:4501',
    [mockDef],
  );
  t = await createTestApp({ oauth });
});
afterAll(async () => {
  await t?.close();
  idp?.close();
});

const actions = async () =>
  (await t.db.admin.select({ a: schema.auditLogs.action }).from(schema.auditLogs)).map((r) => r.a);

describe('provider registry', () => {
  it('enables only providers with both id and secret, using the dashboard-proxied callback', () => {
    const none = configuredOAuth({ GOOGLE_CLIENT_ID: 'x' }, 'https://app.example.com');
    expect(none).toEqual([]);
    const both = configuredOAuth(
      { GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y', GITHUB_CLIENT_ID: 'g' },
      'https://app.example.com/',
    );
    expect(both.map((p) => p.id)).toEqual(['google']);
    expect(both[0]!.config.redirectURI).toBe('https://app.example.com/api/auth/callback/google');
  });

  it('lists configured providers (no secrets) in the public status', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/v1/platform/status' });
    expect(res.json().data.socialProviders).toEqual([{ id: 'mock', label: 'Mock' }]);
    expect(res.body).not.toContain('csecret');
    const bare = await createTestApp();
    const res2 = await bare.app.inject({ method: 'GET', url: '/v1/platform/status' });
    expect(res2.json().data.socialProviders).toEqual([]);
    await bare.close();
  });
});

describe('social login', () => {
  it('sends state and a PKCE S256 challenge to the provider', async () => {
    const { url } = await oauthSignIn(t, 'none-yet');
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:4501/api/auth/callback/mock',
    );
  });

  it('rejects a callback with a wrong state', async () => {
    setProfile('forged', { email: 'forged@example.com' });
    const start = await post(t, '/auth/sign-in/social', {
      provider: 'mock',
      callbackURL: CALLBACK,
      disableRedirect: true,
    });
    const back = await t.app.inject({
      method: 'GET',
      url: '/auth/callback/mock?code=forged&state=not-the-state',
      headers: { cookie: oauthCookie(start) },
    });
    expect(back.statusCode).toBe(302);
    expect(String(back.headers.location)).toContain('error=');
    expect(oauthCookie(back)).not.toContain('session_token');
    const rows = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'forged@example.com'));
    expect(rows).toHaveLength(0);
  });

  it('signs a new user up with a verified provider email, with no verification email', async () => {
    setProfile('new', { email: 'new.person@example.com', name: 'New Person' });
    const mailsBefore = t.mails.length;
    const r = await oauthSignIn(t, 'new');
    expect(r.back.statusCode).toBe(302);
    expect(String(r.back.headers.location)).toBe(CALLBACK);
    expect(r.cookie).toContain('session_token');
    expect(t.mails.length).toBe(mailsBefore);

    const [u] = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'new.person@example.com'));
    expect(u?.emailVerified).toBe(true);
    const accts = await t.db.admin
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, u!.id));
    expect(accts.map((a) => a.providerId)).toEqual(['mock']);
    const session = await t.app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie: r.cookie },
    });
    expect(session.json().user.email).toBe('new.person@example.com');
    expect(await actions()).toEqual(
      expect.arrayContaining(['auth.oauth.account_added', 'auth.oauth.sign_in']),
    );
  });

  it('signs the same person in again without creating a second user', async () => {
    const r = await oauthSignIn(t, 'new');
    expect(r.cookie).toContain('session_token');
    const rows = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'new.person@example.com'));
    expect(rows).toHaveLength(1);
  });

  async function verifiedPasswordUser(email: string) {
    await post(t, '/auth/sign-up/email', { name: 'Pw', email, password: PASSWORD });
    const token = t.mails.at(-1)!.token;
    await t.app.inject({ method: 'GET', url: `/auth/verify-email?token=${token}` });
  }

  it('links a verified, matching provider email to the existing account', async () => {
    await verifiedPasswordUser('link@example.com');
    setProfile('link', { email: 'link@example.com' });
    const r = await oauthSignIn(t, 'link');
    expect(r.cookie).toContain('session_token');
    const rows = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'link@example.com'));
    expect(rows).toHaveLength(1);
    const accts = await t.db.admin
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, rows[0]!.id));
    expect(accts.map((a) => a.providerId).sort()).toEqual(['credential', 'mock']);
  });

  it('never links when the provider does not verify the email', async () => {
    await verifiedPasswordUser('victim@example.com');
    setProfile('unverified', { email: 'victim@example.com', email_verified: false });
    const r = await oauthSignIn(t, 'unverified');
    expect(r.cookie).not.toContain('session_token');
    expect(String(r.back.headers.location)).toContain('error=');
    const [u] = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'victim@example.com'));
    const accts = await t.db.admin
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, u!.id));
    expect(accts.map((a) => a.providerId)).toEqual(['credential']);
    expect(await actions()).toContain('auth.oauth.refused');
  });

  it('never links into an account whose own email is still unverified', async () => {
    await post(t, '/auth/sign-up/email', {
      name: 'Pre',
      email: 'prehijack@example.com',
      password: PASSWORD,
    });
    setProfile('prehijack', { email: 'prehijack@example.com' });
    const r = await oauthSignIn(t, 'prehijack');
    expect(r.cookie).not.toContain('session_token');
    const [u] = await t.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'prehijack@example.com'));
    const accts = await t.db.admin
      .select()
      .from(schema.authAccounts)
      .where(eq(schema.authAccounts.userId, u!.id));
    expect(accts.map((a) => a.providerId)).toEqual(['credential']);
  });

  it('keeps TOTP: a social sign-in by a 2FA user gets a challenge, not a session', async () => {
    await verifiedPasswordUser('twofa@example.com');
    const login = await post(t, '/auth/sign-in/email', {
      email: 'twofa@example.com',
      password: PASSWORD,
    });
    const cookie = oauthCookie(login);
    const enable = await post(t, '/auth/two-factor/enable', { password: PASSWORD }, cookie);
    const secret = new TextDecoder().decode(
      base32.decode(new URL(enable.json().totpURI).searchParams.get('secret')!),
    );
    await post(t, '/auth/two-factor/verify-totp', { code: await createOTP(secret).totp() }, cookie);

    setProfile('twofa', { email: 'twofa@example.com' });
    const r = await oauthSignIn(t, 'twofa');
    expect(r.back.statusCode).toBe(302);
    expect(r.cookie).not.toContain('session_token');
    expect(r.cookie).toContain('two_factor');
    // The challenge cookie is not a session.
    const noSession = await t.app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie: r.cookie },
    });
    expect(noSession.json()).toBeNull();

    const bad = await post(t, '/auth/two-factor/verify-totp', { code: '000000' }, r.cookie);
    expect(bad.statusCode).toBeGreaterThanOrEqual(400);
    const ok = await post(
      t,
      '/auth/two-factor/verify-totp',
      { code: await createOTP(secret).totp() },
      r.cookie,
    );
    expect(ok.statusCode).toBe(200);
    expect(oauthCookie(ok)).toContain('session_token');
    expect(await actions()).toContain('auth.oauth.second_factor_required');
  });

  it('lets a social-only user enrol 2FA without a password', async () => {
    setProfile('nopw', { email: 'nopw@example.com' });
    const r = await oauthSignIn(t, 'nopw');
    const enable = await post(t, '/auth/two-factor/enable', {}, r.cookie);
    expect(enable.statusCode).toBe(200);
    expect(enable.json().totpURI).toContain('otpauth://');
  });

  it('refuses disabled accounts', async () => {
    setProfile('off', { email: 'off@example.com' });
    await oauthSignIn(t, 'off');
    await t.db.admin
      .update(schema.users)
      .set({ disabledAt: new Date() })
      .where(eq(schema.users.email, 'off@example.com'));
    const r = await oauthSignIn(t, 'off');
    expect(r.cookie).not.toContain('session_token');
  });
});

describe('linked providers', () => {
  it('lists and unlinks a provider, but never the last sign-in method', async () => {
    // Password + mock: unlinking mock is fine.
    const login = await post(t, '/auth/sign-in/email', {
      email: 'link@example.com',
      password: PASSWORD,
    });
    const cookie = oauthCookie(login);
    const list = await t.app.inject({
      method: 'GET',
      url: '/auth/list-accounts',
      headers: { cookie },
    });
    const accounts = list.json() as { id: string; providerId: string }[];
    expect(accounts.map((a) => a.providerId).sort()).toEqual(['credential', 'mock']);
    const mock = accounts.find((a) => a.providerId === 'mock')!;
    const un = await post(t, '/auth/unlink-account', { accountId: mock.id }, cookie);
    expect(un.statusCode).toBe(200);
    expect(await actions()).toContain('auth.oauth.unlink');

    // The password is now the only method left.
    const rest = await t.app.inject({
      method: 'GET',
      url: '/auth/list-accounts',
      headers: { cookie },
    });
    const only = (rest.json() as { id: string }[])[0]!;
    const refused = await post(t, '/auth/unlink-account', { accountId: only.id }, cookie);
    expect(refused.statusCode).toBe(400);

    // Social-only user cannot drop their only provider either.
    const r = await oauthSignIn(t, 'new');
    const l2 = await t.app.inject({
      method: 'GET',
      url: '/auth/list-accounts',
      headers: { cookie: r.cookie },
    });
    const sole = (l2.json() as { id: string }[])[0]!;
    const refused2 = await post(t, '/auth/unlink-account', { accountId: sole.id }, r.cookie);
    expect(refused2.statusCode).toBe(400);
  });
});

describe('sign-up switch', () => {
  it('blocks new social sign-ups when sign-up is closed, but not existing users', async () => {
    const oauth = configuredOAuth(
      { MOCK_CLIENT_ID: 'cid', MOCK_CLIENT_SECRET: 'csecret' },
      'http://localhost:4501',
      [mockDef],
    );
    const closed = await createTestApp({ oauth, signupEnabled: false });
    setProfile('closed', { email: 'closed@example.com' });
    const r = await oauthSignIn(closed, 'closed');
    expect(r.cookie).not.toContain('session_token');
    expect(String(r.back.headers.location)).toContain('error=');
    const rows = await closed.db.admin
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, 'closed@example.com'));
    expect(rows).toHaveLength(0);
    await closed.close();
  });
});
