import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Metrics } from '@ddotmail/observability';

/**
 * Request timing by route template (never by URL, so ids and tokens cannot reach labels) plus a
 * /metrics endpoint. /metrics needs `Authorization: Bearer <token>`; with no token configured it
 * does not exist. It must also never be routed publicly (nginx), the token is a second layer.
 */
export function applyMetrics(fastify: FastifyInstance, metrics: Metrics, token?: string): void {
  fastify.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    if (route === '/metrics') return;
    metrics.httpDuration
      .labels(req.method, route, `${Math.floor(reply.statusCode / 100)}xx`)
      .observe(reply.elapsedTime / 1000);
  });
  fastify.get('/metrics', async (req, reply) => {
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const ok =
      !!token &&
      given.length === token.length &&
      timingSafeEqual(Buffer.from(given), Buffer.from(token));
    if (!token) return reply.status(404).send({ error: 'not_found' });
    if (!ok) return reply.status(401).send({ error: 'unauthorized' });
    void reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });
}
