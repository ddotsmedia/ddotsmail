import { describe, expect, it } from 'vitest';
import { checkStatus, internalUrls } from './status';

const urls = { api: 'http://api:4500/', docs: 'http://docs:8080' };

const rows = (states: Record<string, string>) =>
  new Response(
    JSON.stringify({
      data: [
        ['database', 'Database'],
        ['worker', 'Delivery worker'],
        ['queue', 'Send queue'],
        ['delivery', 'Email delivery'],
        ['webhooks', 'Customer webhooks'],
      ].map(([id, name]) => ({ id, name, state: states[id!] ?? 'operational' })),
    }),
    { status: 200 },
  );
const healthy = rows({});

describe('checkStatus', () => {
  it('reports up when the API is ready and docs answer', async () => {
    const seen: string[] = [];
    const res = await checkStatus(urls, async (u) => {
      seen.push(u);
      return u.endsWith('/v1/platform/health') ? healthy : new Response('{}', { status: 200 });
    });
    expect(seen.sort()).toEqual([
      'http://api:4500/readyz',
      'http://api:4500/v1/platform/health',
      'http://docs:8080/index.html',
    ]);
    expect(res.map((c) => c.name)).toEqual([
      'Dashboard',
      'Email API',
      'Database',
      'Delivery worker',
      'Send queue',
      'Email delivery',
      'Customer webhooks',
      'Documentation',
    ]);
    expect(res.every((c) => c.state === 'up')).toBe(true);
  });
  it('reports down on errors and refused connections', async () => {
    const res = await checkStatus(urls, async (u) => {
      if (u.includes('docs')) throw new Error('ECONNREFUSED');
      return new Response('', { status: 503 });
    });
    expect(res.find((c) => c.name === 'Email API')?.state).toBe('down');
    expect(res.find((c) => c.name === 'Documentation')?.state).toBe('down');
  });
  it('shows a dead worker and a stuck queue even though the API is up', async () => {
    const res = await checkStatus(urls, async (u) =>
      u.endsWith('/v1/platform/health')
        ? rows({ worker: 'down', queue: 'degraded' })
        : new Response('{}', { status: 200 }),
    );
    const st = (n: string) => res.find((c) => c.name === n)?.state;
    expect(st('Email API')).toBe('up');
    expect(st('Delivery worker')).toBe('down');
    expect(st('Send queue')).toBe('degraded');
  });
  it('never reports delivery components as up when the health endpoint is unreachable', async () => {
    const res = await checkStatus(urls, async (u) => {
      if (u.endsWith('/v1/platform/health')) throw new Error('ECONNREFUSED');
      return new Response('{}', { status: 200 });
    });
    for (const n of ['Database', 'Delivery worker', 'Send queue', 'Email delivery'])
      expect(res.find((c) => c.name === n)?.state).toBe('unknown');
  });
  it('uses the configured internal addresses', () => {
    expect(internalUrls({ API_INTERNAL_URL: 'http://ddotmail-api:4500' }).api).toBe(
      'http://ddotmail-api:4500',
    );
    expect(internalUrls({}).api).toBe('http://127.0.0.1:4500');
  });
});
