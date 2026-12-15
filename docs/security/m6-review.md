# M6 security review (domains and the send gate)

Scope: packages/engine/src/domains, apps/api (domains service/controllers, send gate), migrations 0010-0011.

## Verified by tests

- Ownership is proven by a DNS TXT token that is checked server-side with our own resolver; nothing is taken from the client.
- A name can be verified in only one organization (partial unique index, decided by the database). A second organization that publishes matching records is marked `failed` with `claimed_by_another_organization`; the first stays verified.
- Send gate: real environments may only send from a verified, non-deleted domain of the key's project, or a subdomain of it. Look-alikes (`evilmail.x.com`, `x.com.evil.io`, parent domain) are refused with 403 `domain_not_verified`. Sandbox environments are not gated.
- A verified domain whose records disappear becomes `failed` and sending stops; it recovers when records return. Timeouts and SERVFAIL are inconclusive and never change a verified domain.
- Unverified domains are given up after 72 hours. Re-check cadence: pending 10 min (1 h after a day), verified 6 h, failed 24 h; manual verify is rate limited to one real check per 15 s per domain.
- SPF matching is token-exact (no substring matches), DKIM compares the key ignoring whitespace and tag order.
- DKIM private keys are generated per domain, sealed with AES-256-GCM, and never returned. Domain routes are in the two-tenant isolation suite.
- Input: names normalized to lowercase A-labels; IP literals, URLs, single labels and bad labels rejected (also enforced by a CHECK constraint).

## Logged for later

| #   | Item                                                                                                                                                       | Plan                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| L19 | The gate runs at submit time only. A message queued just before a domain fails is still sent                                                               | Re-check at claim time in the sender (M9)                     |
| L20 | We generate DKIM keys but providers (Resend, SES) sign with their own keys today, so the DKIM record is verified but not yet used to sign                  | Use it when the SMTP/own-signing path lands (M10)             |
| L21 | Subdomain delegation: a subdomain of a domain verified by another organization can be registered by anyone and verified with its own records               | Decide policy (block or require parent consent) before launch |
| L22 | No `domain.verified` / `domain.failed` customer webhooks yet (they are audited)                                                                            | M9                                                            |
| L23 | `chaos.test.ts` failed once when the whole suite ran in parallel and passed on three isolated reruns and one full rerun: it is timing-sensitive under load | Widen its deadlines if it recurs                              |
