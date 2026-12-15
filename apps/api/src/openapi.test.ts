import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteRegistry } from './access/route-registry.js';
import { apiKeyRoutes, buildOpenApi } from './openapi.js';
import { createTestApp, type TestApp } from './test-app.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe('openapi', () => {
  it('documents exactly the API-key routes of the running app (no drift)', () => {
    const live = t.app
      .get(RouteRegistry)
      .list()
      .filter((r) => r.rule?.kind === 'apikey')
      .map((r) => `${r.method} ${r.path}`)
      .sort();
    expect(
      apiKeyRoutes()
        .map((r) => `${r.method} ${r.path}`)
        .sort(),
    ).toEqual(live);
  });

  it('is a valid-looking OpenAPI 3.1 document with bodies derived from the real schemas', () => {
    const doc = buildOpenApi() as {
      openapi: string;
      paths: Record<
        string,
        Record<string, { operationId: string; requestBody?: unknown; security: unknown[] }>
      >;
    };
    expect(doc.openapi).toBe('3.1.0');
    const send = doc.paths['/emails']!.post!;
    expect(JSON.stringify(send.requestBody)).toContain('"from"');
    expect(send.security).toEqual([{ bearerAuth: ['emails:send'] }]);
    expect(doc.paths['/templates/{templateId}/versions/{version}/publish']).toBeTruthy();
    const ids = Object.values(doc.paths).flatMap((p) => Object.values(p).map((o) => o.operationId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches the committed docs/openapi.json (regenerate with OPENAPI_WRITE=1)', async () => {
    const file = new URL('../../../docs/openapi.json', import.meta.url);
    const text = `${JSON.stringify(buildOpenApi(), null, 2)}\n`;
    if (process.env.OPENAPI_WRITE) writeFileSync(file, text);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(file, 'utf8')).toBe(text);
  });
});
