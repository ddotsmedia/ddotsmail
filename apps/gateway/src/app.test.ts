import { describe, expect, it } from 'vitest';
import { createMetrics } from '@ddotmail/observability';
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

describe('gateway metrics', () => {
  it('is hidden without a token and serves counters with the right one', async () => {
    const metrics = createMetrics();
    metrics.smtpAuthFailures.inc();
    const app = buildApp({ metrics, metricsToken: 'tok' });
    expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
    const bad = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer nope' },
    });
    expect(bad.statusCode).toBe(404);
    const ok = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer tok' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('ddotmail_smtp_auth_failures_total 1');
    await app.close();
    expect((await buildApp().inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
  });
});
