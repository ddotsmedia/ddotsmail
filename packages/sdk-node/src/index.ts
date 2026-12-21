import { randomUUID } from 'node:crypto';

export type Tag = { name: string; value: string };
export type SendEmailInput = {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  reply_to?: string[];
  subject?: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  tags?: Tag[];
  template?: { id: string; variables?: Record<string, string | number | boolean> };
  stream?: 'transactional' | 'marketing';
  scheduled_at?: string | Date;
};
export type SendEmailResult = {
  id: string;
  status: string;
  recipients: { id: string; address: string; type: string; state: string }[];
};
export type Page<T> = { data: T[]; next_cursor: string | null };
// Response bodies are open objects: the API may add fields without a new SDK version.
export type Obj = Record<string, unknown>;

export class DdotMailError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'DdotMailError';
  }
}

export type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type ClientOptions = {
  baseUrl?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
  /** Retries for safe requests (GET, DELETE, and sends with an idempotency key). Default 2. */
  maxRetries?: number;
};

type Req = {
  method: string;
  path: string;
  query?: Obj;
  body?: unknown;
  headers?: Record<string, string>;
  retry: boolean;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DdotMail {
  private readonly base: string;
  private readonly doFetch: FetchFn;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(
    private readonly apiKey: string,
    opts: ClientOptions = {},
  ) {
    if (!apiKey) throw new Error('DdotMail: an API key is required');
    this.base = (opts.baseUrl ?? 'https://api.ddotsmail.com').replace(/\/+$/, '');
    this.doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchFn);
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 2;
  }

  readonly emails = {
    /** Sends an email. An idempotency key is generated when none is given, so retries cannot duplicate it. */
    send: async (input: SendEmailInput, o: { idempotencyKey?: string } = {}) =>
      (
        await this.request<SendEmailResult>({
          method: 'POST',
          path: '/v1/emails',
          body: {
            ...input,
            ...(input.scheduled_at instanceof Date
              ? { scheduled_at: input.scheduled_at.toISOString() }
              : {}),
          },
          headers: { 'idempotency-key': o.idempotencyKey ?? randomUUID() },
          retry: true,
        })
      ).data,
    get: async (id: string) => (await this.get<Obj>(`/v1/emails/${enc(id)}`)).data,
    list: (q: { limit?: number; cursor?: string } = {}) =>
      this.get<Obj[]>('/v1/emails', q) as Promise<Page<Obj>>,
    events: (id: string) => this.get<Obj[]>(`/v1/emails/${enc(id)}/events`),
  };

  readonly domains = {
    list: () => this.get<Obj[]>('/v1/domains'),
    create: async (name: string) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: '/v1/domains',
          body: { name },
          retry: false,
        })
      ).data,
    get: async (id: string) => (await this.get<Obj>(`/v1/domains/${enc(id)}`)).data,
    verify: async (id: string) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: `/v1/domains/${enc(id)}/verify`,
          body: {},
          retry: true,
        })
      ).data,
    remove: (id: string) =>
      this.request<Obj>({ method: 'DELETE', path: `/v1/domains/${enc(id)}`, retry: true }),
  };

  readonly templates = {
    list: () => this.get<Obj[]>('/v1/templates'),
    create: async (input: {
      name: string;
      subject: string;
      html?: string;
      text?: string;
      variables?: Obj;
    }) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: '/v1/templates',
          body: input,
          retry: false,
        })
      ).data,
    get: async (id: string) => (await this.get<Obj>(`/v1/templates/${enc(id)}`)).data,
    remove: (id: string) =>
      this.request<Obj>({ method: 'DELETE', path: `/v1/templates/${enc(id)}`, retry: true }),
    addVersion: async (
      id: string,
      input: { subject: string; html?: string; text?: string; variables?: Obj },
    ) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: `/v1/templates/${enc(id)}/versions`,
          body: input,
          retry: false,
        })
      ).data,
    publish: async (id: string, version: number) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: `/v1/templates/${enc(id)}/versions/${version}/publish`,
          body: {},
          retry: true,
        })
      ).data,
    render: async (
      id: string,
      version: number,
      variables: Record<string, string | number | boolean> = {},
    ) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: `/v1/templates/${enc(id)}/versions/${version}/render`,
          body: { variables },
          retry: true,
        })
      ).data,
  };

  /** Email verification (codes and links). Never retried automatically: a retry could send a second email. */
  readonly verifications = {
    start: async (input: {
      from: string;
      to: string;
      app_name?: string;
      link_url?: string;
      ttl_seconds?: number;
    }) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: '/v1/verifications',
          body: input,
          retry: false,
        })
      ).data,
    /** Pass `{ id, code }` for the emailed code or `{ token }` for the link. Rejects with code `invalid_or_expired`. */
    verify: async (input: { id: string; code: string } | { token: string }) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: '/v1/verifications/verify',
          body: input,
          retry: false,
        })
      ).data,
    resend: async (id: string) =>
      (
        await this.request<Obj>({
          method: 'POST',
          path: `/v1/verifications/${enc(id)}/resend`,
          body: {},
          retry: false,
        })
      ).data,
  };

  readonly usage = {
    get: (q: { from?: string; to?: string; group_by?: 'day' | 'metric' | 'stream' } = {}) =>
      this.request<Obj[]>({ method: 'GET', path: '/v1/usage', query: q, retry: true }),
  };

  whoami = async () => (await this.get<Obj>('/v1/whoami')).data;

  private get<T>(path: string, query?: Obj) {
    return this.request<T>({ method: 'GET', path, query, retry: true });
  }

  /** Returns the parsed JSON body (`{ data, ... }`). Throws DdotMailError on a non-2xx answer. */
  async request<T>(r: Req): Promise<{ data: T } & Obj> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(r.query ?? {}))
      if (v !== undefined && v !== null) qs.set(k, String(v));
    const url = `${this.base}${r.path}${qs.size ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.apiKey}`,
      accept: 'application/json',
      ...(r.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...r.headers,
    };
    const attempts = r.retry ? this.maxRetries + 1 : 1;
    for (let i = 1; ; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      try {
        const res = await this.doFetch(url, {
          method: r.method,
          headers,
          ...(r.body !== undefined ? { body: JSON.stringify(r.body) } : {}),
          signal: ctrl.signal,
        });
        const text = await res.text();
        let json: unknown;
        try {
          json = text ? JSON.parse(text) : {};
        } catch {
          json = {};
        }
        if (res.status >= 200 && res.status < 300) return json as { data: T } & Obj;
        if (i < attempts && (res.status === 429 || res.status >= 500 || res.status === 409)) {
          const ra = Number(res.headers.get('retry-after'));
          await sleep(
            Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : 200 * 2 ** (i - 1),
          );
          continue;
        }
        const b = json as { code?: string; message?: string; title?: string };
        throw new DdotMailError(
          b.message ?? b.title ?? `HTTP ${res.status}`,
          res.status,
          b.code ?? `http_${res.status}`,
          json,
        );
      } catch (e) {
        if (e instanceof DdotMailError) throw e;
        if (i < attempts) {
          await sleep(200 * 2 ** (i - 1));
          continue;
        }
        throw new DdotMailError(
          (e as Error).name === 'AbortError' ? 'request timed out' : 'network error',
          0,
          (e as Error).name === 'AbortError' ? 'timeout' : 'network_error',
        );
      } finally {
        clearTimeout(timer);
      }
    }
  }
}

const enc = encodeURIComponent;
