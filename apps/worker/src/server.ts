import { createServer, type Server } from 'node:http';

/** Worker skeleton: a health-only HTTP server. Queue consumers are added in M3. */
export function createHealthServer(): Server {
  return createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/healthz')
      return send(200, { status: 'ok', service: 'worker' });
    if (req.method === 'GET' && req.url === '/readyz')
      return send(200, { status: 'ready', service: 'worker', checks: {} });
    send(404, { error: 'not_found' });
  });
}
