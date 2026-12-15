# M10 security review (providers, router, failover)

Scope: packages/providers (SES, SendGrid, SMTP relay, shared contract suite), packages/engine router and reconciliation, worker provider selection, new env variables.

## Verified by tests

- One contract suite (success, caller errors permanent, rate limit/5xx/network/timeout transient, unparseable reply transient, no body or credential in results, idempotency key sent) runs against Resend, SES, SendGrid and the SMTP relay.
- SES requests are signed with a hand-written SigV4 that matches the AWS "get-vanilla" test vector. The secret key never appears in headers or results. No SDK was added.
- Errors never copy provider text into results or logs (it can echo addresses or message data); only a short code and status are kept.
- SMTP relay: STARTTLS is required unless `allowPlaintext` is set, certificates are verified unless `allowSelfSigned` is set, file and URL access are disabled in the mail library, and the Message-ID is derived from the idempotency key so retries carry the same id.
- Router rules: fail over immediately only when the provider definitely did not take the message (429, 503, throttling, SMTP 4xx); caller errors are never re-sent elsewhere; account-level permanent errors (bad key, suspended, paused, auth failed) fail over; if every provider fails the result is transient, never a permanent failure.
- Outage simulation with the real sender and database: a rate-limited primary and a hard outage both deliver every message exactly once via the secondary; a lost answer is retried on the same provider and deduped by its idempotency key.
- The attempt log and events name the provider that actually handled each send, so provider webhooks map to the right adapter.

## Residual duplicate risk (by design)

Timeouts, network errors, 500/502/504 and malformed 2xx are ambiguous. The router does not fail over on one of them; it retries the same provider (idempotent) and only moves on once that provider's circuit opens. If the first provider had really accepted the message and then stayed down, the secondary could deliver a second copy. `findPossibleDuplicates` lists exactly those recipients (read only, admin role); a test proves it flags the case.

## Logged for later

| #   | Item                                                                                                        | Plan                                                   |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| L39 | No live check against real SES, SendGrid or an SMTP relay; fixtures are synthetic                           | Manual item once keys exist                            |
| L40 | SES and SendGrid have no idempotency key, so only Resend dedupes a retry on its side                        | Rely on the router rules and the duplicate report      |
| L41 | `findPossibleDuplicates` is not yet run on a schedule or exported as a metric                               | Add a worker loop and gauge with M12 abuse controls    |
| L42 | Provider webhooks for SES and SendGrid are not ingested (only Resend); delivery events for them are missing | Add inbound endpoints when a second provider goes live |
| L43 | Router circuit state is per worker process                                                                  | Share through Redis if several workers are run         |
