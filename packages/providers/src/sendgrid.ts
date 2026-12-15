import { callProvider, parseJson, retryAfterMs, type HttpReply } from './http.js';
import type { FetchLike, ProviderAdapter, ProviderResult, ProviderSendRequest } from './types.js';

export type SendGridOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
};

/** "Name <addr>" or "addr" to SendGrid's {email, name}. */
function address(a: string): { email: string; name?: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(a);
  if (!m) return { email: a.trim() };
  const name = m[1]!.replace(/^"|"$/g, '');
  return name ? { email: m[2]!, name } : { email: m[2]! };
}

/** SendGrid v3 mail/send. A 202 carries the message id in the x-message-id header. */
export class SendGridAdapter implements ProviderAdapter {
  readonly name = 'sendgrid';
  private readonly base: string;
  private readonly doFetch: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: SendGridOptions) {
    this.base = opts.baseUrl ?? 'https://api.sendgrid.com';
    this.doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  send(req: ProviderSendRequest): Promise<ProviderResult> {
    const content = [
      ...(req.text !== undefined ? [{ type: 'text/plain', value: req.text }] : []),
      ...(req.html !== undefined ? [{ type: 'text/html', value: req.html }] : []),
    ];
    const payload = {
      personalizations: [
        {
          to: req.to.map(address),
          ...(req.cc?.length ? { cc: req.cc.map(address) } : {}),
          ...(req.bcc?.length ? { bcc: req.bcc.map(address) } : {}),
          subject: req.subject,
          ...(req.headers && Object.keys(req.headers).length ? { headers: req.headers } : {}),
        },
      ],
      from: address(req.from),
      ...(req.replyTo?.length ? { reply_to_list: req.replyTo.map(address) } : {}),
      content,
      ...(req.tags?.length ? { categories: req.tags.map((t) => `${t.name}:${t.value}`) } : {}),
    };
    return callProvider(
      this.doFetch,
      this.timeoutMs,
      `${this.base}/v3/mail/send`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.opts.apiKey}`,
          'content-type': 'application/json',
          // SendGrid has no idempotency header; the key travels as a custom arg so it appears in
          // event webhooks and reconciliation can find a message the first attempt actually sent.
          'x-ddotmail-idempotency-key': req.idempotencyKey,
        },
        body: JSON.stringify({ ...payload, custom_args: { idempotency_key: req.idempotencyKey } }),
      },
      (res) => this.interpret(res),
    );
  }

  private async interpret(res: HttpReply): Promise<ProviderResult> {
    const raw = await res.text();
    if (res.status >= 200 && res.status < 300) {
      const id = res.headers.get('x-message-id');
      return id
        ? { outcome: 'ok', providerMessageId: id }
        : { outcome: 'transient', code: 'malformed_response', httpStatus: res.status };
    }
    const errors = parseJson(raw).errors;
    const first = Array.isArray(errors)
      ? (errors[0] as { field?: unknown } | undefined)
      : undefined;
    const code =
      typeof first?.field === 'string' ? `http_${res.status}_${first.field}` : `http_${res.status}`;
    if (res.status === 429 || res.status >= 500)
      return {
        outcome: 'transient',
        code: `http_${res.status}`,
        httpStatus: res.status,
        ...(retryAfterMs(res).retryAfterMs
          ? retryAfterMs(res)
          : res.status === 429
            ? { retryAfterMs: 30_000 }
            : {}),
      };
    if (res.status >= 400) return { outcome: 'permanent', code, httpStatus: res.status };
    return { outcome: 'transient', code: `http_${res.status}`, httpStatus: res.status };
  }
}
