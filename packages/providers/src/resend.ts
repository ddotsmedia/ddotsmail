import type { FetchLike, ProviderAdapter, ProviderResult, ProviderSendRequest } from './types.js';

export type ResendOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
};

/** Error names Resend documents as caller mistakes: retrying cannot help. */
const PERMANENT = new Set([
  'validation_error',
  'missing_required_field',
  'invalid_idempotent_request',
  'invalid_from_address',
  'invalid_to_address',
  'invalid_access',
  'invalid_parameter',
  'invalid_attachment',
  'missing_api_key',
  'invalid_api_key',
  'restricted_api_key',
  'not_found',
  'method_not_allowed',
  'security_error',
]);

export class ResendAdapter implements ProviderAdapter {
  readonly name = 'resend';
  private readonly base: string;
  private readonly doFetch: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: ResendOptions) {
    this.base = opts.baseUrl ?? 'https://api.resend.com';
    this.doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async send(req: ProviderSendRequest): Promise<ProviderResult> {
    const payload = {
      from: req.from,
      to: req.to,
      ...(req.cc?.length ? { cc: req.cc } : {}),
      ...(req.bcc?.length ? { bcc: req.bcc } : {}),
      ...(req.replyTo?.length ? { reply_to: req.replyTo } : {}),
      subject: req.subject,
      ...(req.html !== undefined ? { html: req.html } : {}),
      ...(req.text !== undefined ? { text: req.text } : {}),
      ...(req.headers && Object.keys(req.headers).length ? { headers: req.headers } : {}),
      ...(req.tags?.length ? { tags: req.tags } : {}),
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.doFetch(`${this.base}/emails`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.opts.apiKey}`,
          'content-type': 'application/json',
          'idempotency-key': req.idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      return await this.interpret(res);
    } catch (e) {
      // Network failure or timeout. The message is deliberately generic: errors can echo request data.
      return {
        outcome: 'transient',
        code: (e as Error).name === 'AbortError' ? 'timeout' : 'network_error',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async interpret(res: Awaited<ReturnType<FetchLike>>): Promise<ProviderResult> {
    const raw = await res.text();
    let json: { id?: unknown; name?: unknown; message?: unknown } = {};
    try {
      json = raw ? JSON.parse(raw) : {};
    } catch {
      /* non-JSON body */
    }
    if (res.status >= 200 && res.status < 300) {
      return typeof json.id === 'string' && json.id
        ? { outcome: 'ok', providerMessageId: json.id }
        : { outcome: 'transient', code: 'malformed_response', httpStatus: res.status };
    }
    const code = typeof json.name === 'string' ? json.name : `http_${res.status}`;
    if (
      res.status === 429 ||
      res.status === 409 /* concurrent idempotent request */ ||
      res.status >= 500
    ) {
      const ra = Number(res.headers.get('retry-after'));
      return {
        outcome: 'transient',
        code,
        httpStatus: res.status,
        ...(Number.isFinite(ra) && ra > 0 ? { retryAfterMs: ra * 1000 } : {}),
      };
    }
    if (PERMANENT.has(code) || (res.status >= 400 && res.status < 500)) {
      return { outcome: 'permanent', code, httpStatus: res.status };
    }
    return { outcome: 'transient', code, httpStatus: res.status };
  }
}
