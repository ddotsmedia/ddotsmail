import { describe, expect, it } from 'vitest';
import { GET as healthz } from './healthz/route';
import { GET as readyz } from './readyz/route';

describe('dashboard health routes', () => {
  it('healthz', async () => {
    const res = healthz();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', service: 'dashboard' });
  });
  it('readyz', async () => {
    expect(((await readyz().json()) as { status: string }).status).toBe('ready');
  });
});
