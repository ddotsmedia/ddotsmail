# M7 security review (SMTP gateway and credentials)

Scope: apps/gateway (smtp.ts, mime.ts, throttle.ts), engine smtp-auth and submit, SMTP credential routes, migration 0012-0013.

## Verified by protocol tests (real Nodemailer clients against the live server, self-signed TLS)

| Threat                       | Result                                                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Open relay                   | No path accepts mail without a verified principal (`authOptional: false`, and MAIL/RCPT/DATA re-check the session). An unauthenticated client gets 5xx and nothing is stored                                                                                 |
| Clear-text credentials       | On the STARTTLS listener AUTH is not advertised and not accepted before TLS (found and fixed: smtp-server advertised it; now disabled per session until TLS). Implicit-TLS listener has no plain mode                                                        |
| Banner / fingerprinting      | Banner is `DdotMail ESMTP`; no library or version strings                                                                                                                                                                                                    |
| Brute force                  | 535 on bad credentials; after 3 failures (test setting; default 5) per IP and per username, exponential lockout returns 454 even for the correct password. Unknown users cost the same HMAC as wrong passwords                                               |
| Credential storage           | 256-bit random password, HMAC-SHA256 with a pepper derived from AUTH_SECRET, shown once, never listed or audited; revoked and expired credentials refused                                                                                                    |
| Sender spoofing              | Envelope MAIL FROM domain must be a verified domain of the credential's project (550 5.7.1); header From is checked again by the engine gate, so envelope/header mismatches are refused; look-alike domains refused; subdomains of a verified domain allowed |
| Header injection             | Fields come from MIME parsing, then the shared schema. A `Bcc:` header in the message adds no recipient; only envelope recipients beyond To/Cc become Bcc, and no Bcc header is stored                                                                       |
| Malformed MIME / attachments | Missing From, binary garbage and attachments get 554 and create no message                                                                                                                                                                                   |
| Resource abuse               | 50 recipients per message (452 beyond), 100 messages per connection, per-IP connection cap with 421, idle timeout, message size cap enforced while streaming (552, never buffered past the cap)                                                              |
| Duplicates                   | A repeated Message-ID for the same credential returns the original message id (idempotency key derived from the credential and a hash of the Message-ID)                                                                                                     |
| Durability                   | 250 is returned only after the engine transaction commits; engine failures map to 4xx (retry) or 5xx (policy), suppressed recipients are handled by the engine                                                                                               |

## Logged for later

| #   | Item                                                                                                                                 | Plan                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| L24 | Throttle state is in memory per process; with several gateway instances an attacker gets attempts x instances. Plan called for Redis | Move to Redis in M12 (abuse controls)             |
| L25 | No per-credential or per-org send rate limit yet (the API has none either)                                                           | M12                                               |
| L26 | Attachments are rejected (no object storage or scanning yet; ClamAV is out of scope by decision D6)                                  | Revisit when storage lands                        |
| L27 | Per-IP caps use the socket address; behind a TCP load balancer the PROXY protocol is needed to see the client IP                     | Add PROXY support in the deployment runbook (M11) |
| L28 | `smtp_credentials` has no allowed-domain list or per-credential limit column; all verified domains of the project are allowed        | Add if a customer needs narrower credentials      |
| L29 | TLS cert reload without restart and ports 465/587 mapping are deployment items; nothing was opened on the VPS                        | Runbook in M11, needs your approval to apply      |
| L30 | Real-client interop (Outlook, Gmail "send as", PHPMailer) not exercised, only Nodemailer                                             | Manual check after deploy                         |
