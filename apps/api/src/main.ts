import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  DEV_AUTH_SECRET,
  DEV_HOST,
  configuredProviders,
  parseEnv,
  platformAdminEmails,
  signupEnabled,
  trustedDashboardOrigins,
} from '@ddotmail/config';
import { createDb, createPool } from '@ddotmail/db';
import { createRedis, createSendQueue } from '@ddotmail/engine';
import { AppModule } from './app.module.js';
import { logMailer } from './auth/mailer.js';
import { createMetrics } from '@ddotmail/observability';
import { applyMetrics } from './metrics.js';
import { applySecurity } from './security.js';

async function bootstrap() {
  const env = parseEnv();
  const production = env.NODE_ENV === 'production';
  const db = createDb(createPool(env.DATABASE_URL));
  // The admin panel uses the BYPASSRLS role through a small separate pool, only behind the
  // platform-admin guard. In production it is enabled only when DATABASE_ADMIN_URL is set.
  const adminDb =
    !production || process.env.DATABASE_ADMIN_URL
      ? createDb(createPool(env.DATABASE_ADMIN_URL, 3))
      : null;
  let queue: ReturnType<typeof createSendQueue> | undefined;
  const queueCounts = async () => {
    if (!queue) {
      const redis = createRedis(env.REDIS_URL);
      // The admin queue page reports Redis errors itself (with a timeout); don't log every reconnect.
      redis.on('error', () => undefined);
      queue = createSendQueue(redis);
    }
    return queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
  };
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({
      db,
      mailer: logMailer,
      secret: env.AUTH_SECRET ?? DEV_AUTH_SECRET,
      baseURL: env.API_PUBLIC_URL,
      trustedOrigins: trustedDashboardOrigins(env),
      production,
      signupEnabled: signupEnabled(env),
      baseDomain: env.BASE_DOMAIN,
      resendWebhookSecret: env.RESEND_WEBHOOK_SECRET,
      adminDb,
      platformAdminEmails: platformAdminEmails(env),
      adminRequire2fa: env.ADMIN_REQUIRE_2FA !== 'false',
      queueCounts,
      providers: configuredProviders(env),
    }),
    new FastifyAdapter(),
    { rawBody: true },
  );
  applySecurity(app.getHttpAdapter().getInstance());
  applyMetrics(app.getHttpAdapter().getInstance(), createMetrics(), env.METRICS_TOKEN);
  app.enableShutdownHooks();
  await app.listen(env.API_PORT, production ? '0.0.0.0' : DEV_HOST);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
