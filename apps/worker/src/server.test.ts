import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHealthServer } from './server.js';

describe('worker health', () => {
  const server = createHealthServer();
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('serves /healthz and /readyz, 404 otherwise', async () => {
    expect(((await (await fetch(`${base}/healthz`)).json()) as { status: string }).status).toBe(
      'ok',
    );
    expect(((await (await fetch(`${base}/readyz`)).json()) as { status: string }).status).toBe(
      'ready',
    );
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });
});
