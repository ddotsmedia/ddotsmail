import type { FastifyInstance } from 'fastify';

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Response headers plus a JSON-only rule for request bodies: Nest/Fastify would otherwise also accept
 * form-encoded bodies, which are what cross-site <form> posts (CSRF) send.
 */
export function applySecurity(fastify: FastifyInstance): void {
  fastify.addHook('onRequest', async (req, reply) => {
    const ct = req.headers['content-type'];
    if (BODY_METHODS.has(req.method) && ct && !/^application\/json\b/i.test(ct)) {
      return reply.status(415).send({
        statusCode: 415,
        error: 'Unsupported Media Type',
        message: 'application/json required',
      });
    }
  });
  fastify.addHook('onSend', async (req, reply) => {
    void reply.header('x-content-type-options', 'nosniff');
    void reply.header('referrer-policy', 'no-referrer');
    if (req.url.startsWith('/v1') || req.url.startsWith('/auth'))
      void reply.header('cache-control', 'no-store');
  });
}
