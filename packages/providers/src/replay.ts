import type { FetchLike } from './types.js';

export type Fx = { status: number; headers?: Record<string, string>; body?: unknown };
export type Seen = { url: string; headers: Record<string, string>; body: string };

/** Test double: replays a canned provider response and records the last request. */
export function replayFetch(fx: Fx, seen: { last?: Seen }): FetchLike {
  return async (url, init) => {
    seen.last = { url, headers: init.headers, body: init.body };
    return {
      status: fx.status,
      headers: { get: (n) => fx.headers?.[n.toLowerCase()] ?? null },
      text: async () =>
        fx.body === undefined
          ? ''
          : typeof fx.body === 'string'
            ? fx.body
            : JSON.stringify(fx.body),
    };
  };
}
export const throwingFetch: FetchLike = async () => {
  throw new Error('ECONNRESET SECRET-BODY');
};
export const hangingFetch: FetchLike = (_u, init) =>
  new Promise((_r, reject) => {
    init.signal?.addEventListener('abort', () =>
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    );
  });
