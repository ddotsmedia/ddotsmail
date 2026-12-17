/** Live component checks for the public status page. Only up/down is exposed, never details. */
export type ComponentStatus = { name: string; state: 'up' | 'down' | 'unknown' };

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

export async function checkStatus(
  urls = internalUrls(),
  fetchImpl: Fetch = fetch,
  timeoutMs = 2500,
): Promise<ComponentStatus[]> {
  const base = (u: string) => u.replace(/\/$/, '');
  const [api, docs] = await Promise.all([
    // /readyz is the API's public readiness endpoint (200 when it can serve requests).
    probe(`${base(urls.api)}/readyz`, fetchImpl, timeoutMs),
    probe(`${base(urls.docs)}/index.html`, fetchImpl, timeoutMs),
  ]);
  return [
    { name: 'Dashboard', state: 'up' },
    { name: 'Email API', state: api },
    { name: 'Documentation', state: docs },
  ];
}
