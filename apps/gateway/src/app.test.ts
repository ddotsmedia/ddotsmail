import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

describe('gateway health', () => {
  it('serves /healthz and /readyz', async () => {
    const app = buildApp();
    const h = await app.inject({ method: 'GET', url: '/healthz' });
    expect(h.statusCode).toBe(200);
    expect(h.json()).toEqual({ status: 'ok', service: 'gateway' });
    const r = await app.inject({ method: 'GET', url: '/readyz' });
    expect(r.json().status).toBe('ready');
    await app.close();
  });
});
