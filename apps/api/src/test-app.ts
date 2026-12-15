import 'reflect-metadata';
import type { Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq, schema } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { AppModule } from './app.module.js';
import type { AuthMailer } from './auth/auth.js';
import { applySecurity } from './security.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

const ORIGIN = 'http://localhost:4501';

export type TestApp = {
  app: NestFastifyApplication;
  db: TestDb;
  mails: { to: string; url: string; token: string }[];
  close(): Promise<void>;
  /** Signs a user up, verifies the email and signs in. Returns the user id and session cookie. */
  signUp(email: string, password?: string): Promise<{ userId: string; cookie: string }>;
  /** Authenticated request helper. */
  req(
    cookie: string | undefined,
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
    url: string,
    payload?: object,
  ): Promise<{ status: number; body: Json }>;
};

/** Boots the real app against a throwaway Postgres; mail is captured, never sent. */
export type TestAppOptions = {
  /** Which Postgres role the app connects as. 'admin' bypasses RLS (used to prove app-level scoping alone holds). */
  dbRole?: 'app' | 'admin';
  /** Extra controllers (used to plant a deliberately leaky route in the isolation meta-test). */
  extraControllers?: Type[];
  signupEnabled?: boolean;
  resendWebhookSecret?: string;
};

export async function createTestApp(opts: TestAppOptions = {}): Promise<TestApp> {
  const db = await createTestDb();
  const mails: TestApp['mails'] = [];
  const mailer: AuthMailer = {
    async sendVerification(to, url, token) {
      mails.push({ to, url, token });
    },
    async sendPasswordReset(to, url, token) {
      mails.push({ to, url, token });
    },
  };
  const mod = await Test.createTestingModule({
    imports: [
      AppModule.register(
        {
          db: opts.dbRole === 'admin' ? db.admin : db.app,
          mailer,
          secret: 'test-secret-test-secret-test-secret-123',
          baseURL: 'http://localhost:4500',
          trustedOrigins: ['http://localhost:4501'],
          production: false,
          signupEnabled: opts.signupEnabled,
          resendWebhookSecret: opts.resendWebhookSecret,
          webhookResolver: async () => [{ address: '93.184.216.34', family: 4 as const }],
        },
        opts.extraControllers,
      ),
    ],
  }).compile();
  const app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), {
    rawBody: true,
  });
  applySecurity(app.getHttpAdapter().getInstance());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const cookieOf = (h: Record<string, unknown>) =>
    ([] as string[])
      .concat((h['set-cookie'] as string | string[] | undefined) ?? [])
      .map((c) => c.split(';')[0]!)
      .filter((c) => !c.endsWith('='))
      .join('; ');
  const self: TestApp = {
    app,
    db,
    mails,
    async signUp(email, password = 'correct horse battery staple') {
      await app.inject({
        method: 'POST',
        url: '/auth/sign-up/email',
        payload: { name: email.split('@')[0]!, email, password },
        headers: { origin: ORIGIN },
      });
      const mail = [...mails].reverse().find((m) => m.to === email)!;
      await app.inject({ method: 'GET', url: `/auth/verify-email?token=${mail.token}` });
      const login = await app.inject({
        method: 'POST',
        url: '/auth/sign-in/email',
        payload: { email, password },
        headers: { origin: ORIGIN },
      });
      const [u] = await db.admin
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, email));
      return { userId: u!.id, cookie: cookieOf(login.headers) };
    },
    async req(cookie, method, url, payload) {
      const res = await app.inject({
        method,
        url,
        payload,
        headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      });
      let body: unknown = res.body;
      try {
        body = res.json();
      } catch {
        /* non-JSON */
      }
      return { status: res.statusCode, body };
    },
    async close() {
      await app.close();
      await db.close();
    },
  };
  return self;
}
