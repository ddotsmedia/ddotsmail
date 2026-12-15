export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Problem `code` from the API (e.g. admin_2fa_required), when present. */
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let json: unknown = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const p = json as { message?: string; code?: string } | undefined;
    throw new ApiError(res.status, p?.message ?? res.statusText, p?.code);
  }
  return json as T;
}
