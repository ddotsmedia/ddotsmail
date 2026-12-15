import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { Metrics } from '@ddotmail/observability';

/** Gateway skeleton: HTTP ingest and SMTP submission land here in later milestones. */
export function buildApp(opts: { metrics?: Metrics; metricsToken?: string } = {}) {
  const app = Fastify({ logger: false });
  app.get('/healthz', async () => ({ status: 'ok', service: 'gateway' }));
  app.get('/readyz', async () => ({ status: 'ready', service: 'gateway', checks: {} }));
  const { metrics, metricsToken } = opts;
  app.get('/metrics', async (req, reply) => {
    const given = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    const want = Buffer.from(metricsToken ?? '');
    if (!metrics || !metricsToken || given.length !== want.length || !timingSafeEqual(given, want))
      return reply.code(404).send();
    void reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });
  return app;
}
