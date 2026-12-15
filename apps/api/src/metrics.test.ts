import { describe, expect, it } from 'vitest';
import { createTestApp } from './test-app.js';
import { createMetrics } from '@ddotmail/observability';
import { applyMetrics } from './metrics.js';

describe('API metrics', () => {
  it('records route templates (not ids), requires the token, and is absent without one', async () => {
    const withToken = await createTestApp({
      beforeInit: (f) => applyMetrics(f, createMetrics(), 'metrics-token-metrics-token'),
    });
    const without = await createTestApp({
      beforeInit: (f) => applyMetrics(f, createMetrics(), undefined),
    });
    try {
      const { cookie } = await withToken.signUp('m@example.com');
      const org = (await withToken.req(cookie, 'POST', '/v1/orgs', { name: 'M', slug: 'metr' }))
        .body.data.id;
      await withToken.req(cookie, 'GET', `/v1/orgs/${org}`);
      await withToken.app.inject({ method: 'GET', url: '/definitely/not/here/123' });

      expect((await withToken.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
      expect(
        (
          await withToken.app.inject({
            method: 'GET',
            url: '/metrics',
            headers: { authorization: 'Bearer wrong-token-wrong-token' },
          })
        ).statusCode,
      ).toBe(401);
      const ok = await withToken.app.inject({
        method: 'GET',
        url: '/metrics',
        headers: { authorization: 'Bearer metrics-token-metrics-token' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.body).toContain(
        'ddotmail_http_request_duration_seconds_count{method="GET",route="/v1/orgs/:orgId",status_class="2xx"} 1',
      );
      expect(ok.body).toContain('route="unmatched"');
      expect(ok.body).not.toContain(org);
      expect(ok.body).not.toContain('m@example.com');
      expect((await without.app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(404);
    } finally {
      await withToken.close();
      await without.close();
    }
  });
});
