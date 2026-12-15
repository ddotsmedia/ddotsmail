import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { resolveSafeTarget, type Resolver } from './ssrf.js';

export type PostResult = { status: number };
export type Poster = (
  url: string,
  init: { headers: Record<string, string>; body: string },
) => Promise<PostResult>;

/**
 * POST with SSRF protection: validates and resolves first, connects to the pinned address (keeping
 * Host/SNI for the original name), never follows redirects, bounds time and response size.
 */
export function createSafePoster(opts: {
  allowHttp?: boolean;
  resolve?: Resolver;
  timeoutMs?: number;
  maxResponseBytes?: number;
}): Poster {
  return async (rawUrl, init) => {
    const target = await resolveSafeTarget(rawUrl, opts);
    const { url } = target;
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    return new Promise<PostResult>((resolve, reject) => {
      const req = send(
        {
          host: target.address,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          servername: url.hostname,
          headers: {
            ...init.headers,
            host: url.host,
            'content-length': String(Buffer.byteLength(init.body)),
          },
          timeout: opts.timeoutMs ?? 10_000,
        },
        (res) => {
          let seen = 0;
          res.on('data', (c: Buffer) => {
            seen += c.length;
            if (seen > (opts.maxResponseBytes ?? 65_536)) res.destroy();
          });
          res.on('close', () => resolve({ status: res.statusCode ?? 0 }));
          res.on('error', () => resolve({ status: res.statusCode ?? 0 }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end(init.body);
    });
  };
}
