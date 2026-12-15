import type { FetchLike, ProviderResult } from './types.js';

export type HttpReply = Awaited<ReturnType<FetchLike>>;

/** Runs one provider call with a timeout. Network errors and timeouts are transient and never echo the error text (it can contain request data). */
export async function callProvider(
  doFetch: FetchLike,
  timeoutMs: number,
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
  interpret: (res: HttpReply) => Promise<ProviderResult>,
): Promise<ProviderResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await interpret(await doFetch(url, { ...init, signal: ctrl.signal }));
  } catch (e) {
    return {
      outcome: 'transient',
      code: (e as Error).name === 'AbortError' ? 'timeout' : 'network_error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parseJson(raw: string): Record<string, unknown> {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function retryAfterMs(res: HttpReply): { retryAfterMs: number } | Record<string, never> {
  const ra = Number(res.headers.get('retry-after'));
  return Number.isFinite(ra) && ra > 0 ? { retryAfterMs: ra * 1000 } : {};
}
