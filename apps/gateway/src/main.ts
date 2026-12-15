import { readFileSync } from 'node:fs';
import { DEV_AUTH_SECRET, DEV_HOST, parseEnv } from '@ddotmail/config';
import { createDb, createPool } from '@ddotmail/db';
import { smtpPepper } from '@ddotmail/engine';
import { createMetrics, logLine } from '@ddotmail/observability';
import { buildApp } from './app.js';
import { createSmtpServer } from './smtp.js';

const env = parseEnv();
const production = env.NODE_ENV === 'production';
const host = production ? '0.0.0.0' : DEV_HOST;
const metrics = createMetrics();
const app = buildApp({ metrics, metricsToken: env.METRICS_TOKEN });
app.listen({ port: env.GATEWAY_PORT, host }).catch((err) => {
  console.error(err);
  process.exit(1);
});

// TLS material is mandatory: the gateway never serves AUTH in clear text.
if (!env.SMTP_TLS_KEY_FILE || !env.SMTP_TLS_CERT_FILE) {
  console.error(
    'SMTP_TLS_KEY_FILE and SMTP_TLS_CERT_FILE are required; SMTP listeners are not started',
  );
} else {
  const db = createDb(createPool(env.DATABASE_URL, 10));
  const tls = {
    key: readFileSync(env.SMTP_TLS_KEY_FILE),
    cert: readFileSync(env.SMTP_TLS_CERT_FILE),
  };
  const pepper = smtpPepper(env.AUTH_SECRET ?? DEV_AUTH_SECRET);
  const log = (event: string, fields: Record<string, unknown>) => {
    if (event === 'smtp.accepted') metrics.smtpSessions.inc({ result: 'accepted' });
    else if (event === 'smtp.auth.failed') {
      metrics.smtpAuthFailures.inc();
      metrics.smtpSessions.inc({ result: 'auth_failed' });
    } else if (event === 'smtp.auth.throttled') metrics.smtpSessions.inc({ result: 'throttled' });
    console.log(logLine(event, fields));
  };
  const submission = createSmtpServer({
    db,
    pepper,
    tls,
    implicitTls: false,
    hostname: `smtp.${env.BASE_DOMAIN}`,
    log,
  });
  const implicit = createSmtpServer({
    db,
    pepper,
    tls,
    implicitTls: true,
    hostname: `smtp.${env.BASE_DOMAIN}`,
    log,
  });
  for (const s of [submission, implicit]) s.on('error', (e) => console.error('[smtp]', e.message));
  submission.listen(env.SMTP_SUBMISSION_PORT, host);
  implicit.listen(env.SMTP_TLS_PORT, host);
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      submission.close();
      implicit.close();
    });
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void app.close());
