import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  DEV_AUTH_SECRET,
  DEV_HOST,
  parseEnv,
  signupEnabled,
  trustedDashboardOrigins,
} from '@ddotmail/config';
import { createDb, createPool } from '@ddotmail/db';
import { AppModule } from './app.module.js';
import { logMailer } from './auth/mailer.js';
import { createMetrics } from '@ddotmail/observability';
import { applyMetrics } from './metrics.js';
import { applySecurity } from './security.js';

async function bootstrap() {
  const env = parseEnv();
  const production = env.NODE_ENV === 'production';
  const db = createDb(createPool(env.DATABASE_URL));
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
