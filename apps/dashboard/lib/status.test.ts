import { describe, expect, it } from 'vitest';
import { checkStatus, internalUrls } from './status';

const urls = { api: 'http://api:4500/', docs: 'http://docs:8080' };

describe('checkStatus', () => {
  it('reports up when the API is ready and docs answer', async () => {
    const seen: string[] = [];
    const res = await checkStatus(urls, async (u) => {
      seen.push(u);
      return new Response('{}', { status: 200 });
    });
    expect(seen.sort()).toEqual(['http://api:4500/readyz', 'http://docs:8080/index.html']);
    expect(res.map((c) => c.state)).toEqual(['up', 'up', 'up']);
  });
  it('reports down on errors and refused connections', async () => {
    const res = await checkStatus(urls, async (u) => {
      if (u.includes('docs')) throw new Error('ECONNREFUSED');
      return new Response('', { status: 503 });
    });
    expect(res.find((c) => c.name === 'Email API')?.state).toBe('down');
    expect(res.find((c) => c.name === 'Documentation')?.state).toBe('down');
  });
  it('uses the configured internal addresses', () => {
    expect(internalUrls({ API_INTERNAL_URL: 'http://ddotmail-api:4500' }).api).toBe(
      'http://ddotmail-api:4500',
    );
    expect(internalUrls({}).api).toBe('http://127.0.0.1:4500');
  });
});
