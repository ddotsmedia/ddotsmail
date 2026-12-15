# Competitor research and prioritized gap list

Date: 2026-12-15. Scope: developer-first transactional email, consent-based mail only.

## Method and caveat

Sources: competitor positioning as summarized by third-party comparison pages
([Sequenzy roundup](https://www.sequenzy.com/blog/best-transactional-email-services),
[DataStackHub Mailtrap alternatives](https://www.datastackhub.com/alternatives-to/mailtrap-alternatives/))
plus general product knowledge. Those pages are written by competitors or affiliates, so treat
each claim as "reported", not verified. Before copying anything onto the public site, check the
vendor's own page. We do not state prices, customers, certifications or legal facts here.

## What DdotsMail already has

Public: home, features, pricing, changelog, status, about, contact, security, privacy, terms,
acceptable use, docs (`/docs`), OG images, sitemap.
Product: REST API, SMTP relay, idempotency keys, scheduled sending, tags, retries, sandbox
environments, domain verification, suppressions, bounce/complaint guard, message logs, webhooks,
usage and plans, templates with versions and render, SDKs (Node, Python, PHP), OpenAPI 3.1,
orgs and roles, 2FA, audit log, scoped API keys, admin panel, direct delivery.

## What competitors offer (reported)

| Product        | Notable pages and features                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Resend         | React Email templates, SMTP, broadcasts, visual editor, inbound, dedicated IPs (gated), framework quickstarts                   |
| Postmark       | Transactional vs broadcast message streams, published delivery speed, template layouts, message history, DMARC digests, inbound |
| Mailgun        | Inbound routes, email validation API, dedicated IPs and pools, SMTP relay                                                       |
| SendGrid       | Subusers, inbound parse, dynamic templates, dedicated IP                                                                        |
| Amazon SES     | Configuration sets to event destinations, receipt rules, dedicated IPs, sandbox until approved                                  |
| Mailtrap       | Sandbox test inbox, separate streams, per-mailbox-provider stats, DKIM rotation, SDK snippets per framework, MCP server         |
| MailerSend     | Inbound routes, drag-and-drop template builder, SMS                                                                             |
| Brevo, Loops   | Marketing automation and lifecycle loops (out of scope for us)                                                                  |
| Plunk          | Small API, open source, self-hostable                                                                                           |
| SparkPost/Bird | Analytics, subaccounts, automatic IP warm-up                                                                                    |
| Mailjet        | EU processing, MJML, template collaboration                                                                                     |
| Mailpace       | No open/click tracking by default, inbound included                                                                             |

Public page types seen across the set: framework and SMTP quickstarts, integrations directory,
deliverability and authentication guides, comparison and alternative pages, free tools (SPF, DKIM,
DMARC checkers, validators), trust/compliance pages (DPA, sub-processors), startup programs,
customers, roadmap, blog, help center.

## Prioritized gap list

Impact and effort are H/M/L. "Own" means it needs facts only the owner has.

### Pages

| #   | Item                                                                                           | Impact | Effort | Notes                                                            |
| --- | ---------------------------------------------------------------------------------------------- | ------ | ------ | ---------------------------------------------------------------- |
| P1  | Free DNS checker (SPF, DKIM, DMARC, MX)                                                        | H      | M      | Classic top-of-funnel tool; read-only lookups; needs rate limit  |
| P2  | Guides hub: quickstarts for Node, Python, PHP, plain SMTP, Next.js, Laravel, Django, WordPress | H      | L      | Static, SEO-friendly, uses real SMTP/API values                  |
| P3  | Email authentication and deliverability guide (SPF, DKIM, DMARC, warm-up, list hygiene)        | H      | L      | Educational, no unverifiable claims                              |
| P4  | Integrations directory page                                                                    | M      | L      | Links to guides                                                  |
| P5  | Roadmap page                                                                                   | M      | L      | Owner picks items to publish                                     |
| P6  | Sub-processors and DPA pages                                                                   | M      | L      | Own: legal entity, processors, signed terms; do not draft claims |
| P7  | Comparison pages (vs Resend, Postmark...)                                                      | M      | M      | Own: needs verified, dated facts per vendor                      |
| P8  | Blog / help center / community                                                                 | M      | M      | Content-heavy; start with guides                                 |
| P9  | Startup program, customers                                                                     | L      | L      | Own: no invented customers or terms                              |
| P10 | Trust page with compliance badges                                                              | M      | L      | Own: only real certifications                                    |

### Product features

| #   | Item                                                     | Impact | Effort | Notes                                                          |
| --- | -------------------------------------------------------- | ------ | ------ | -------------------------------------------------------------- |
| F1  | Webhook delivery log and replay                          | H      | M      | Debuggability; we already store events                         |
| F2  | Test/sandbox inbox viewer in dashboard                   | H      | M      | Sandbox environments exist; add a viewer for captured messages |
| F3  | API key permission presets in UI (send-only etc.)        | M      | L      | Scoped keys exist; surface presets                             |
| F4  | Usage alerts (80%/100% of plan by email)                 | M      | L      | Plan/usage data already exists                                 |
| F5  | Open/click tracking toggle per domain                    | M      | M      | Default stays off, consent friendly                            |
| F6  | Email validation endpoint (syntax, MX, disposable, role) | M      | M      | Protects sender reputation                                     |
| F7  | Message streams (transactional vs broadcast)             | M      | H      | Needs IP/reputation separation; defer                          |
| F8  | Inbound email routing                                    | M      | H      | Needs MX, parsing, storage; defer                              |
| F9  | Dedicated IPs and warm-up                                | M      | H      | Needs infrastructure; defer until moved off the shared VPS     |
| F10 | Bounce analytics by provider, deliverability dashboard   | M      | M      | Needs aggregation of existing events                           |
| F11 | React Email / MJML template authoring                    | M      | M      | Node SDK helper first                                          |
| F12 | Subaccounts, SSO/SAML                                    | L      | H      | Later; orgs/projects cover most cases                          |
| F13 | Contacts, audiences, broadcasts, A/B tests               | L      | H      | Marketing scope; keep out                                      |

## Recommended build order

1. Guides hub with quickstarts and the authentication guide (P2, P3, P4). Static, low risk.
2. Free DNS checker (P1).
3. Then, as follow-ups: F1 webhook replay, F4 usage alerts, F2 inbox viewer.

Owner-only items (P6, P7, P9, P10) are left until facts are supplied.
