import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = new URL('../../../scripts/load/loadtest.mjs', import.meta.url).pathname;

describe('loadtest script', () => {
  it('prints a report and exits 0 against a healthy server', async () => {
    const srv = createServer((_q, r) => r.writeHead(202).end('{}')).listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const port = (srv.address() as { port: number }).port;
    try {
      const { stdout } = await run('node', [
        script,
        '--url',
        `http://127.0.0.1:${port}`,
        '--key',
        'k',
        '--from',
        'a@b.dev',
        '--requests',
        '50',
        '--concurrency',
        '5',
      ]);
      const r = JSON.parse(stdout);
      expect(r.requests).toBe(50);
      expect(r.statuses['202']).toBe(50);
      expect(r.error_rate).toBe(0);
    } finally {
      srv.close();
    }
  });
  it('exits non-zero when the error rate is too high', async () => {
    const srv = createServer((_q, r) => r.writeHead(500).end()).listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const port = (srv.address() as { port: number }).port;
    try {
      await expect(
        run('node', [
          script,
          '--url',
          `http://127.0.0.1:${port}`,
          '--key',
          'k',
          '--from',
          'a@b.dev',
          '--requests',
          '10',
        ]),
      ).rejects.toMatchObject({ code: 1 });
    } finally {
      srv.close();
    }
  });
});
