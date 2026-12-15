import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../test-app.js';

let t: TestApp;
let cookie: string;
beforeAll(async () => {
  t = await createTestApp();
  ({ cookie } = await t.signUp('sec@example.com'));
});
afterAll(async () => {
  await t?.close();
});

describe('security hardening', () => {
  it('rejects cookie-authenticated writes from a foreign origin, allows our own', async () => {
    const evil = await t.app.inject({
      method: 'POST',
      url: '/v1/orgs',
      payload: { name: 'X', slug: 'evil-org' },
      headers: { cookie, origin: 'https://evil.example' },
    });
    expect(evil.statusCode).toBe(403);
    const ok = await t.req(cookie, 'POST', '/v1/orgs', { name: 'X', slug: 'good-org' });
    expect(ok.status).toBe(201);
  });

  it('does not accept form-encoded or text bodies on JSON routes', async () => {
    for (const ct of ['application/x-www-form-urlencoded', 'text/plain']) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/v1/orgs',
        payload: 'name=X&slug=form-org',
        headers: { cookie, 'content-type': ct, origin: 'http://localhost:4501' },
      });
      expect(r.statusCode).toBe(415);
    }
  });

  it('errors do not leak internals', async () => {
    const r = await t.req(cookie, 'GET', '/v1/orgs/not-a-uuid');
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/select|postgres|stack/i);
  });
});

describe('sign-up switch', () => {
  it('SIGNUP_ENABLED=false blocks account creation', async () => {
    const closed = await createTestApp({ signupEnabled: false });
    try {
      const r = await closed.app.inject({
        method: 'POST',
        url: '/auth/sign-up/email',
        payload: { name: 'N', email: 'nope@example.com', password: 'correct horse battery staple' },
        headers: { origin: 'http://localhost:4501' },
      });
      expect(r.statusCode).toBeGreaterThanOrEqual(400);
      expect(closed.mails).toHaveLength(0);
    } finally {
      await closed.close();
    }
  });
});
