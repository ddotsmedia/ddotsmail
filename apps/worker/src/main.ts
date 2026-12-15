import { readFileSync } from 'node:fs';
import {
  DEV_AUTH_SECRET,
  DEV_HOST,
  directDeliveryEnabled,
  mailNames,
  parseEnv,
} from '@ddotmail/config';
import { loadDkimKey } from '@ddotmail/providers';
import { createMetrics, refreshDbMetrics } from '@ddotmail/observability';
import { createHealthServer } from './server.js';
import { startWorker } from './runtime.js';

const env = parseEnv();
const production = env.NODE_ENV === 'production';
const names = mailNames(env);
const directEnabled = directDeliveryEnabled(env);
const platformDkim = loadDkimKey(env.DKIM_KEY_DIR, env.BASE_DOMAIN, env.PLATFORM_DKIM_SELECTOR);
if (directEnabled)
  console.log(
    `[worker] direct delivery on: EHLO ${names.ehloName}, bounces to ${names.bounceDomain}, platform DKIM ${platformDkim ? 'loaded' : 'not configured'}`,
  );
const running = await startWorker({
  direct: directEnabled
    ? {
        ...names,
        requireTls: env.DIRECT_REQUIRE_TLS === 'true',
        perDomainPerMinute: env.DIRECT_PER_DOMAIN_PER_MINUTE,
        platformDkim,
      }
    : undefined,
  bounceMx:
    directEnabled && env.BOUNCE_SMTP_PORT > 0
      ? {
          port: env.BOUNCE_SMTP_PORT,
          host: production ? '0.0.0.0' : DEV_HOST,
          ...(env.SMTP_TLS_KEY_FILE && env.SMTP_TLS_CERT_FILE
            ? {
                tls: {
                  key: readFileSync(env.SMTP_TLS_KEY_FILE),
                  cert: readFileSync(env.SMTP_TLS_CERT_FILE),
                },
              }
            : {}),
        }
      : undefined,
  databaseAdminUrl: env.DATABASE_ADMIN_URL,
  redisUrl: env.REDIS_URL,
  production,
  resendApiKey: env.RESEND_API_KEY,
  sendgridApiKey: env.SENDGRID_API_KEY,
  ses:
    env.SES_REGION && env.SES_ACCESS_KEY_ID && env.SES_SECRET_ACCESS_KEY
      ? {
          region: env.SES_REGION,
          accessKeyId: env.SES_ACCESS_KEY_ID,
          secretAccessKey: env.SES_SECRET_ACCESS_KEY,
          sessionToken: env.SES_SESSION_TOKEN,
          configurationSet: env.SES_CONFIGURATION_SET,
        }
      : undefined,
  smtpRelay: env.SMTP_RELAY_HOST
    ? {
        host: env.SMTP_RELAY_HOST,
        port: env.SMTP_RELAY_PORT,
        secure: env.SMTP_RELAY_SECURE === 'true',
        user: env.SMTP_RELAY_USER,
        pass: env.SMTP_RELAY_PASS,
      }
    : undefined,
  providerOrder: env.PROVIDER_ORDER.split(',')
    .map((x) => x.trim())
    .filter(Boolean),
  authSecret: env.AUTH_SECRET ?? DEV_AUTH_SECRET,
});
const metrics = createMetrics();
const server = createHealthServer(
  () => running.ready(),
  async () => {
    await refreshDbMetrics(metrics, running.db).catch((e: Error) =>
      console.error('[worker] metrics refresh failed:', e.message),
    );
    return { contentType: metrics.registry.contentType, body: await metrics.registry.metrics() };
  },
);
server.listen(env.WORKER_PORT, production ? '0.0.0.0' : DEV_HOST);

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    server.close();
    void running.stop().finally(() => process.exit(0));
  });
}
