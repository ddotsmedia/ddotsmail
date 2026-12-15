import Fastify from 'fastify';

/** Gateway skeleton: HTTP ingest and SMTP submission land here in later milestones. */
export function buildApp() {
  const app = Fastify({ logger: false });
  app.get('/healthz', async () => ({ status: 'ok', service: 'gateway' }));
  app.get('/readyz', async () => ({ status: 'ready', service: 'gateway', checks: {} }));
  return app;
}
