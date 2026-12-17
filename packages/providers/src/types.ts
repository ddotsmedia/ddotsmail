/** What the engine hands a provider for one recipient group. Never includes secrets. */
export type ProviderSendRequest = {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
  /** Stable per recipient group so provider-side retries cannot duplicate the send. */
  idempotencyKey: string;
  /** Set by the engine for customer mail; direct delivery uses them for DKIM lookup and bounce addresses. */
  organizationId?: string;
  messageId?: string;
  /** Lower-cased recipient address to its recipient row id. */
  recipientIds?: Record<string, string>;
};

/**
 * What direct SMTP delivery knows about one recipient. None of these means "in the inbox":
 * - destination_accepted: the recipient's MX answered 250 to the final dot (it took responsibility).
 * - accepted_unknown: the connection failed after the final dot was sent and before a reply, so the
 *   MX may or may not have accepted. Never retried automatically (a retry could duplicate the mail).
 * - transient_rejected / permanent_rejected: the MX (or DNS) definitely did not accept the message.
 */
export type SmtpOutcome =
  'destination_accepted' | 'accepted_unknown' | 'transient_rejected' | 'permanent_rejected';

/** Outcome for one recipient when a provider reports recipients separately (direct delivery). */
export type RecipientResult =
  | {
      outcome: 'ok';
      providerMessageId: string;
      /** @deprecated Providers must not claim inbox delivery; no adapter sets this any more. */
      delivered?: boolean;
      /** Set by direct delivery. Absent for managed providers (plain `ok` means accepted). */
      smtpOutcome?: 'destination_accepted' | 'accepted_unknown';
      /** Diagnostic code, set with accepted_unknown. */
      code?: string;
    }
  | { outcome: 'transient'; code: string; retryAfterMs?: number; smtpOutcome?: SmtpOutcome }
  | {
      outcome: 'permanent';
      code: string;
      hardBounce?: boolean;
      smtpStatus?: string;
      smtpOutcome?: SmtpOutcome;
    };

/** `provider` is set by a router to name the adapter that actually produced the result. */
export type ProviderResult = (
  | { outcome: 'ok'; providerMessageId: string }
  /** Retry later with backoff (rate limit, 5xx, network, timeout). */
  | { outcome: 'transient'; code: string; retryAfterMs?: number; httpStatus?: number }
  /** Never retry (bad request, auth failure, rejected recipient). */
  | { outcome: 'permanent'; code: string; httpStatus?: number }
) & {
  provider?: string;
  /**
   * Per lower-cased recipient address, when the provider knows it. Recipients not listed take the
   * overall outcome. The overall outcome is `ok` when any recipient was accepted, so a router never
   * re-sends an accepted message elsewhere.
   */
  perRecipient?: Record<string, RecipientResult>;
};

export interface ProviderAdapter {
  readonly name: string;
  send(req: ProviderSendRequest): Promise<ProviderResult>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;
