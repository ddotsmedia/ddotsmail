/** Live component checks for the public status page. Only up/down is exposed, never details. */
export type ComponentStatus = { name: string; state: 'up' | 'degraded' | 'down' | 'unknown' };

type Fetch = (url: string, init: { signal: AbortSignal; cache: 'no-store' }) => Promise<Response>;

/**
 * Internal service addresses. The dashboard image sets these at build time AND at run time; before
 * the fix the run-time image had no API_INTERNAL_URL, so the check hit 127.0.0.1 inside the dashboard
 * container and always reported the API as unavailable.
 */
export function internalUrls(env: Record<string, string | undefined> = process.env) {
  return {
    api: env.API_INTERNAL_URL || 'http://127.0.0.1:4500',
    docs: env.DOCS_INTERNAL_URL || 'http://127.0.0.1:4505',
  };
}

async function probe(url: string, fetchImpl: Fetch, timeoutMs: number) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
    return res.ok ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

const fromHealth: Record<string, ComponentStatus['state']> = {
  operational: 'up',
  degraded: 'degraded',
  down: 'down',
  unknown: 'unknown',
};

/**
 * Delivery-side health (database, worker heartbeat, send queue, delivery path, webhooks) from the
 * API's public /v1/platform/health. If the API cannot be reached these show as unknown (the API row
 * already says down), never as operational.
 */
async function deliveryHealth(
  apiBase: string,
  fetchImpl: Fetch,
  timeoutMs: number,
): Promise<ComponentStatus[]> {
  const fallback = [
    'Database',
    'Delivery worker',
    'Send queue',
    'Email delivery',
    'Customer webhooks',
  ].map((name) => ({ name, state: 'unknown' as const }));
  try {
    const res = await fetchImpl(`${apiBase}/v1/platform/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    if (!res.ok) return fallback;
    const body = (await res.json()) as { data?: { name?: unknown; state?: unknown }[] };
    const rows = (body.data ?? []).flatMap((c) =>
      typeof c.name === 'string' && typeof c.state === 'string'
        ? [{ name: c.name, state: fromHealth[c.state] ?? ('unknown' as const) }]
        : [],
    );
    return rows.length ? rows : fallback;
  } catch {
    return fallback;
  }
}

export async function checkStatus(
  urls = internalUrls(),
  fetchImpl: Fetch = fetch,
  timeoutMs = 2500,
): Promise<ComponentStatus[]> {
  const base = (u: string) => u.replace(/\/$/, '');
  const [api, docs, delivery] = await Promise.all([
    // /readyz is the API's public readiness endpoint (200 when it can serve requests).
    probe(`${base(urls.api)}/readyz`, fetchImpl, timeoutMs),
    probe(`${base(urls.docs)}/index.html`, fetchImpl, timeoutMs),
    deliveryHealth(base(urls.api), fetchImpl, timeoutMs),
  ]);
  return [
    { name: 'Dashboard', state: 'up' },
    { name: 'Email API', state: api },
    ...delivery,
    { name: 'Documentation', state: docs },
  ];
}
