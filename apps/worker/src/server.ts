import { createServer, type Server } from 'node:http';

type Ready = () => Promise<Record<string, boolean>>;
/** Returns Prometheus text for GET /metrics (internal port only; never routed publicly). */
type Metrics = () => Promise<{ contentType: string; body: string }>;

/** Health endpoints. /readyz reports 503 until dependencies answer. */
export function createHealthServer(ready: Ready = async () => ({}), metrics?: Metrics): Server {
  return createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/healthz')
      return send(200, { status: 'ok', service: 'worker' });
    if (req.method === 'GET' && req.url === '/readyz') {
      ready().then(
        (checks) => {
          const ok = Object.values(checks).every(Boolean);
          send(ok ? 200 : 503, { status: ok ? 'ready' : 'not_ready', service: 'worker', checks });
        },
        () => send(503, { status: 'not_ready', service: 'worker', checks: {} }),
      );
      return;
    }
    if (req.method === 'GET' && req.url === '/metrics' && metrics) {
      metrics().then(
        (m) => {
          res.writeHead(200, { 'content-type': m.contentType });
          res.end(m.body);
        },
        () => send(500, { error: 'metrics_unavailable' }),
      );
      return;
    }
    send(404, { error: 'not_found' });
  });
}
