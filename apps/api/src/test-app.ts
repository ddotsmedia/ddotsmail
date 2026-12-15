import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { AppModule } from './app.module.js';
import type { AuthMailer } from './auth/auth.js';

export type TestApp = {
  app: NestFastifyApplication;
  db: TestDb;
  mails: { to: string; url: string; token: string }[];
  close(): Promise<void>;
};

/** Boots the real app against a throwaway Postgres; mail is captured, never sent. */
export async function createTestApp(): Promise<TestApp> {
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
      AppModule.register({
        db: db.app,
        mailer,
        secret: 'test-secret-test-secret-test-secret-123',
        baseURL: 'http://localhost:4500',
        trustedOrigins: ['http://localhost:4501'],
        production: false,
      }),
    ],
  }).compile();
  const app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return {
    app,
    db,
    mails,
    async close() {
      await app.close();
      await db.close();
    },
  };
}
