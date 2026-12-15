/** Live component checks for the public status page. Only up/down is exposed, never details. */
export type ComponentStatus = { name: string; state: 'up' | 'down' | 'unknown' };

type Fetch = (url: string, init: { signal: AbortSignal; cache: 'no-store' }) => Promise<Response>;

export async function checkStatus(
  apiBase = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4500',
  fetchImpl: Fetch = fetch,
  timeoutMs = 2500,
): Promise<ComponentStatus[]> {
  let api: ComponentStatus['state'] = 'unknown';
  try {
    const res = await fetchImpl(`${apiBase.replace(/\/$/, '')}/readyz`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    api = res.ok ? 'up' : 'down';
  } catch {
    api = 'down';
  }
  return [
    { name: 'Dashboard', state: 'up' },
    { name: 'Email API', state: api },
  ];
}
