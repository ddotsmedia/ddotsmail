import { callProvider, parseJson, retryAfterMs, type HttpReply } from './http.js';
import { signV4 } from './sigv4.js';
import type { FetchLike, ProviderAdapter, ProviderResult, ProviderSendRequest } from './types.js';

export type SesOptions = {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Optional SES configuration set (event publishing for reconciliation). */
  configurationSet?: string;
  baseUrl?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
};

/** SES errors that mean the request itself is wrong or the account cannot send: retrying cannot help. */
const PERMANENT = new Set([
  'BadRequestException',
  'MessageRejected',
  'MailFromDomainNotVerifiedException',
  'NotFoundException',
  'AccountSuspendedException',
  'SendingPausedException',
  'ValidationException',
  'AccessDeniedException',
  'UnrecognizedClientException',
  'InvalidSignatureException',
  'IncompleteSignature',
  'MissingAuthenticationToken',
]);

/** Amazon SES v2 SendEmail over HTTPS with SigV4 (no SDK). SES has no idempotency key. */
export class SesAdapter implements ProviderAdapter {
  readonly name = 'ses';
  private readonly base: string;
  private readonly doFetch: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: SesOptions) {
    this.base = opts.baseUrl ?? `https://email.${opts.region}.amazonaws.com`;
    this.doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  send(req: ProviderSendRequest): Promise<ProviderResult> {
    const payload = {
      FromEmailAddress: req.from,
      Destination: {
        ToAddresses: req.to,
        ...(req.cc?.length ? { CcAddresses: req.cc } : {}),
        ...(req.bcc?.length ? { BccAddresses: req.bcc } : {}),
      },
      ...(req.replyTo?.length ? { ReplyToAddresses: req.replyTo } : {}),
      Content: {
        Simple: {
          Subject: { Data: req.subject, Charset: 'UTF-8' },
          Body: {
            ...(req.html !== undefined ? { Html: { Data: req.html, Charset: 'UTF-8' } } : {}),
            ...(req.text !== undefined ? { Text: { Data: req.text, Charset: 'UTF-8' } } : {}),
          },
          ...(req.headers && Object.keys(req.headers).length
            ? { Headers: Object.entries(req.headers).map(([Name, Value]) => ({ Name, Value })) }
            : {}),
        },
      },
      ...(req.tags?.length
        ? { EmailTags: req.tags.map((t) => ({ Name: t.name, Value: t.value })) }
        : {}),
      ...(this.opts.configurationSet ? { ConfigurationSetName: this.opts.configurationSet } : {}),
    };
    const body = JSON.stringify(payload);
    const url = new URL(`${this.base}/v2/email/outbound-emails`);
    const amzDate = (this.opts.now?.() ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, '');
    const headers = signV4({
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/json',
        // Not understood by SES; recorded so a captured request can be matched to our attempt.
        'x-ddotmail-idempotency-key': req.idempotencyKey,
      },
      body,
      region: this.opts.region,
      service: 'ses',
      accessKeyId: this.opts.accessKeyId,
      secretAccessKey: this.opts.secretAccessKey,
      sessionToken: this.opts.sessionToken,
      amzDate,
    });
    return callProvider(
      this.doFetch,
      this.timeoutMs,
      url.toString(),
      { method: 'POST', headers, body },
      (res) => this.interpret(res),
    );
  }

  private async interpret(res: HttpReply): Promise<ProviderResult> {
    const json = parseJson(await res.text());
    if (res.status >= 200 && res.status < 300) {
      return typeof json.MessageId === 'string' && json.MessageId
        ? { outcome: 'ok', providerMessageId: json.MessageId }
        : { outcome: 'transient', code: 'malformed_response', httpStatus: res.status };
    }
    const raw =
      res.headers.get('x-amzn-errortype') ?? (typeof json.__type === 'string' ? json.__type : '');
    const code = raw.split(':')[0]!.split('#').pop() || `http_${res.status}`;
    if (
      res.status === 429 ||
      res.status >= 500 ||
      /Throttl|TooManyRequests|LimitExceeded/.test(code)
    )
      return {
        outcome: 'transient',
        code,
        httpStatus: res.status,
        ...(retryAfterMs(res).retryAfterMs ? retryAfterMs(res) : { retryAfterMs: 30_000 }),
      };
    if (PERMANENT.has(code) || (res.status >= 400 && res.status < 500))
      return { outcome: 'permanent', code, httpStatus: res.status };
    return { outcome: 'transient', code, httpStatus: res.status };
  }
}
