# Sending suqly.com verification emails through DdotsMail

This guide walks through sending sign-up verification emails for suqly.com through the live DdotsMail service (dashboard `https://app.ddotsmail.com`, API `https://api.ddotsmail.com`). It is based on the code on `main` as of 2026-12-15 (v0.1.3 deployed).

> **Read section 0 first.** Steps 1 to 5 work today. Real delivery to inboxes does not, until the blockers in section 0 are cleared.

## 0. What does not work in production yet

| #   | Blocker                                                                                                                                                                                                                                                          | Effect                                                                                                                                                                                                                                 | Who clears it                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | **No sending provider is configured, so the worker is stopped.** The last deploy started only `api`, `dashboard` and `docs`.                                                                                                                                     | `POST /v1/emails` answers `202`, but the message stays `queued` and nothing leaves the system. The background domain re-check and webhook delivery also run in the worker, so they are paused too.                                     | Owner: put one provider key (`RESEND_API_KEY`, or `SES_*`, `SENDGRID_API_KEY`, `SMTP_RELAY_*`) in the VPS `deploy/.env`, then redeploy so the worker starts. Queued messages are picked up when it starts. |
| B2  | **DdotsMail does not DKIM-sign mail itself.** It creates a DKIM key for each domain and asks for the record, but the provider adapters pass mail to the provider unsigned by DdotsMail.                                                                          | The upstream provider signs. So **suqly.com must also be added and verified in the provider's own account** (for example Resend's Domains page), with the provider's own DNS records. Otherwise the provider refuses the From address. | Owner, once the provider is chosen.                                                                                                                                                                        |
| B3  | **`spf.ddotsmail.com` is not published.** The SPF record DdotsMail asks for is `include:spf.ddotsmail.com`, but no deploy step or runbook step creates that TXT record.                                                                                          | DdotsMail's verification still passes (it only looks for the include text), but receivers' SPF checks hit a missing include (permerror), which hurts deliverability.                                                                   | Owner: add a TXT record at `spf.ddotsmail.com` containing the provider's SPF (for example `v=spf1 include:amazonses.com ~all` for Resend or SES, `include:sendgrid.net` for SendGrid).                     |
| B4  | **Public SMTP (465/587) is closed.** `vps-smtp` has never been run and the gateway container is not started.                                                                                                                                                     | SMTP sending does not work. Use the HTTP API (this guide).                                                                                                                                                                             | Owner: run the `vps-smtp` workflow and type YES, only if suqly.com needs SMTP.                                                                                                                             |
| B5  | **New accounts are capped.** Free plan: 3,000 emails/month and 100/day. On top, new-account warm-up: 100/day on days 0-1, 500 on days 2-3, 2,000 on days 4-6, 10,000 on days 7-13, then no warm-up cap. Paid plans have placeholder prices and Stripe is a stub. | More than 100 verification emails a day will get `429 quota_exceeded` in the first weeks.                                                                                                                                              | Owner: as platform admin, set `warmup_exempt` and/or attach a paid plan to the suqly organization in the database (no admin UI yet).                                                                       |
| B6  | **Bounce and complaint events only come back from Resend.** The only inbound provider webhook is `POST https://api.ddotsmail.com/webhooks/resend` (Svix-signed). SES and SendGrid feedback is not wired.                                                         | With SES or SendGrid you get `sent`/`failed`, but not `delivered`/`bounced`/`complained`, and bounced addresses are not suppressed automatically.                                                                                      | Owner: prefer Resend; set `RESEND_WEBHOOK_SECRET` and point a Resend webhook at that URL.                                                                                                                  |
| B7  | **Signing up.** Account e-mail verification also needs a provider, so the first account is verified with the `vps-account` workflow, and signup is closed in production unless `SIGNUP_ENABLED=true`.                                                            | A separate suqly.com login may not be possible.                                                                                                                                                                                        | Simplest: use the existing owner account and create a `suqly` organization in it.                                                                                                                          |
| B8  | **ddotsmail.com DNS was not checked from here** (this sandbox cannot resolve it).                                                                                                                                                                                | Unknown whether `spf.ddotsmail.com` or any sending records exist.                                                                                                                                                                      | Run `vps-status` (read-only) or `nslookup -type=TXT spf.ddotsmail.com 1.1.1.1`.                                                                                                                            |

Recommended order: B1 + B2 with Resend (it also solves B6), then B3, then raise limits (B5) before launch.

## 1. Account, organization and project

1. Sign in at `https://app.ddotsmail.com`.
2. Create an organization (for example `Suqly`) and a project (for example `suqly-web`).
3. Each project has two environments: **production** (real sending, needs a verified domain) and **development** (sandbox: accepted and logged, never delivered, no domain needed). Build and test against development first.

## 2. Add and verify suqly.com

Dashboard **Domains → Add domain → `suqly.com`**, or with a production key that has `domains:write`:

```bash
curl -X POST https://api.ddotsmail.com/v1/domains \
  -H "Authorization: Bearer $DDOTMAIL_KEY" -H "Content-Type: application/json" \
  -d '{"name":"suqly.com"}'
```

The answer lists the exact records. They have this shape (the token and the key are unique to your domain; copy them from the dashboard, not from here):

| Purpose   | Type | Host                            | Value                                   | Required |
| --------- | ---- | ------------------------------- | --------------------------------------- | -------- |
| ownership | TXT  | `_ddotmail-verify.suqly.com`    | `ddotmail-verification=<token>`         | yes      |
| spf       | TXT  | `suqly.com`                     | `v=spf1 include:spf.ddotsmail.com ~all` | yes      |
| dkim      | TXT  | `ddotmail._domainkey.suqly.com` | `v=DKIM1; k=rsa; p=<public key>`        | yes      |
| dmarc     | TXT  | `_dmarc.suqly.com`              | `v=DMARC1; p=none`                      | no       |

Notes:

- **One SPF record only.** If suqly.com already has `v=spf1 ...` (for example for Google Workspace), do not add a second one. Add `include:spf.ddotsmail.com` to the existing record: `v=spf1 include:_spf.google.com include:spf.ddotsmail.com ~all`. DdotsMail accepts any SPF record that contains the include.
- In most DNS panels the host is entered without the domain (`_ddotmail-verify`, `ddotmail._domainkey`, `_dmarc`, `@`).
- If suqly.com already has a DMARC record, keep it.
- There is no return-path record in the current version, even though `apps/docs/content/domains.md` mentions one.
- **Also add the provider's records (blocker B2).** With Resend, add suqly.com in Resend and create the records it shows (typically a DKIM TXT at `resend._domainkey`, plus an MX and an SPF TXT on the `send` subdomain). These do not conflict with the DdotsMail records.

Then press **Verify** or call `POST /v1/domains/{id}/verify` (at most once every 15 seconds per domain). The three required records must match before the status becomes `verified`. While the worker is stopped (B1) there is no automatic re-check, so press Verify yourself after DNS has spread. Sending from `suqly.com` or any subdomain (such as `mail.suqly.com`) is allowed once it is verified.

## 3. API key

On the **production** environment page, create a key named `suqly-web` with scope `emails:send` only (add `templates:write` temporarily if you create the template by API). The key (`ddm_...`) is shown once. Store it as a server-side secret on the suqly.com backend (for example `DDOTMAIL_KEY`), never in browser or mobile code. `GET /v1/whoami` confirms which project and environment a key belongs to.

## 4. Verification template

Dashboard **Templates → New**, or by API (`templates:write`):

```bash
curl -X POST https://api.ddotsmail.com/v1/templates \
  -H "Authorization: Bearer $DDOTMAIL_KEY" -H "Content-Type: application/json" \
  -d '{
    "name": "verify-email",
    "subject": "Confirm your Suqly account",
    "html": "<p>Hi {{name}},</p><p>Confirm your email: <a href=\"{{verify_url}}\">verify my account</a></p><p>Or enter code <b>{{code}}</b>. It expires in {{expires_minutes}} minutes.</p>",
    "text": "Hi {{name}},\nConfirm your email: {{verify_url}}\nCode: {{code}} (expires in {{expires_minutes}} minutes)",
    "variables": {
      "name": {"type": "string", "default": "there"},
      "verify_url": {"type": "string", "required": true},
      "code": {"type": "string", "required": true},
      "expires_minutes": {"type": "number", "default": 30}
    }
  }'
```

This creates version 1 but does **not** publish it. Publish it, and optionally preview first:

```bash
curl -X POST https://api.ddotsmail.com/v1/templates/$TEMPLATE_ID/versions/1/render \
  -H "Authorization: Bearer $DDOTMAIL_KEY" -H "Content-Type: application/json" \
  -d '{"variables":{"verify_url":"https://suqly.com/verify?t=abc","code":"482913"}}'
curl -X POST https://api.ddotsmail.com/v1/templates/$TEMPLATE_ID/versions/1/publish \
  -H "Authorization: Bearer $DDOTMAIL_KEY"
```

Template rules: only plain `{{name}}` placeholders (no conditionals or loops), values are HTML-escaped, at most 50 variables. Sending with an unpublished template gives `422 template_not_published`. Edits create a new version, which you publish when ready; sends always use the published one.

## 5. Send the verification email

### curl

```bash
curl -X POST https://api.ddotsmail.com/v1/emails \
  -H "Authorization: Bearer $DDOTMAIL_KEY" \
  -H "Idempotency-Key: verify-<user_id>-<token_id>" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "Suqly <no-reply@suqly.com>",
    "to": ["new.user@example.com"],
    "reply_to": ["support@suqly.com"],
    "template": {
      "id": "<TEMPLATE_ID>",
      "variables": {"name": "Amina", "verify_url": "https://suqly.com/verify?t=abc", "code": "482913"}
    },
    "tags": [{"name": "type", "value": "verify_email"}]
  }'
```

`202 Accepted` with `{"data":{"id":"...","status":"accepted","recipients":[...]}}`. Repeating the same request with the same `Idempotency-Key` returns the original message with `200` and sends nothing new.

### Node (fetch, Node 18+)

```js
// server-side only
export async function sendVerificationEmail({ userId, tokenId, email, name, verifyUrl, code }) {
  const res = await fetch('https://api.ddotsmail.com/v1/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.DDOTMAIL_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `verify-${userId}-${tokenId}`,
    },
    body: JSON.stringify({
      from: 'Suqly <no-reply@suqly.com>',
      to: [email],
      template: {
        id: process.env.DDOTMAIL_VERIFY_TEMPLATE_ID,
        variables: { name, verify_url: verifyUrl, code },
      },
      tags: [{ name: 'type', value: 'verify_email' }],
    }),
  });
  if (res.status === 202 || res.status === 200) return (await res.json()).data.id;
  const err = await res.json().catch(() => ({}));
  // Retry 429 (after Retry-After) and 5xx with the SAME Idempotency-Key. Do not retry other 4xx.
  throw Object.assign(new Error(err.message ?? `DdotsMail ${res.status}`), {
    status: res.status,
    code: err.code,
    retryAfter: res.headers.get('retry-after'),
  });
}
```

The repository also has a Node SDK (`packages/sdk-node`, `@ddotmail/node`) that adds idempotency keys and safe retries, plus generated Python and PHP clients in `sdks/`. None is published to a package registry yet, so plain fetch is the simplest choice for suqly.com today.

Errors worth handling (body is `application/problem+json`, branch on `code`):

| Status / code                                                                     | Meaning for suqly.com                                                           |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `401`                                                                             | Wrong or revoked key.                                                           |
| `403 domain_not_verified`                                                         | suqly.com is not verified in this project (or the key is from another project). |
| `403 account_suspended`                                                           | Bounce or complaint rate too high (see section 7).                              |
| `404 template_not_found` / `422 template_not_published` / `422 invalid_variables` | Template id, publish state or a required variable is wrong.                     |
| `422 validation_error`                                                            | Bad address, more than 50 recipients, and so on.                                |
| `429 quota_exceeded`                                                              | Plan, daily or warm-up cap. `Retry-After` says when it resets.                  |

## 6. Bounces, complaints and webhooks

- **Suppressions are automatic.** A hard bounce or a complaint adds the address to the organization's suppression list. Later sends to it are accepted but not delivered, and you get a `suppressed` event. Manage the list in the dashboard (**Suppressions**) or `/v1/orgs/{orgId}/suppressions`.
- **Webhooks to suqly.com:** on the production environment page add an endpoint, for example `https://suqly.com/api/ddotsmail-webhook` (must be public HTTPS), and choose events. For verification emails the useful ones are `delivered`, `bounced`, `complained`, `suppressed` and `failed`. The signing secret (`whsec_...`) is shown once.
- Each delivery is a `POST` with this body:

  ```json
  {
    "id": "<event id>",
    "type": "bounced",
    "created_at": "2026-12-15T15:00:00.000Z",
    "data": {
      "email_id": "...",
      "recipient_id": "...",
      "to": "new.user@example.com",
      "project_id": "...",
      "environment_id": "...",
      "bounce_type": "<from provider>",
      "message": "..."
    }
  }
  ```

  Headers: `ddotmail-id`, `ddotmail-timestamp`, `ddotmail-signature: t=<ts>,v1=<hex>`. Verify the HMAC-SHA256 of `"<t>.<raw body>"` with the secret, compare in constant time, reject timestamps older than 5 minutes, and ignore repeated `ddotmail-id` values. Code: `apps/docs/content/webhooks.md`.

- **What suqly.com should do:** on `bounced` or `suppressed`, mark the address as undeliverable and show "we could not reach this address, check it or use another" on the sign-up screen instead of offering endless resends. On `complained`, stop all mail to that user.
- Answer `2xx` quickly. Failures are retried with growing delays; an endpoint that keeps failing is disabled.
- Remember B1 and B6: webhooks are only delivered while the worker runs, and delivery/bounce events only arrive with Resend as provider.

## 7. Limits

| Limit                                    | Value                                                                |
| ---------------------------------------- | -------------------------------------------------------------------- |
| Recipients per message (to + cc + bcc)   | 50                                                                   |
| Body (`html`, `text`)                    | 1 MB each; template source 512 KB                                    |
| Subject                                  | 998 characters                                                       |
| Tags / custom headers                    | 10 / 20                                                              |
| Free plan                                | 3,000/month, 100/day                                                 |
| Warm-up (new organization)               | 100/day (days 0-1), 500 (2-3), 2,000 (4-6), 10,000 (7-13), then none |
| Domains per project                      | 50                                                                   |
| Verify button                            | once per 15 s per domain                                             |
| Abuse thresholds (7 days, min 100 sends) | warn at 5% bounces or 0.1% complaints; auto-suspend at 10% or 0.3%   |

Good practice for verification mail: send one email per sign-up, rate-limit "resend code" on suqly.com's side (for example once per 60 s, 5 per hour), and do not send to addresses that already bounced.

## 8. Launch checklist

1. Owner clears B1 (provider key, worker running) and B2 (suqly.com verified at the provider).
2. Owner publishes `spf.ddotsmail.com` (B3).
3. suqly.com records added; domain shows `verified` in DdotsMail.
4. Template published; production key stored on the suqly.com server.
5. Test send to a Gmail and an Outlook address; check headers show `spf=pass`, `dkim=pass`, `dmarc=pass`; check the message timeline in **Message logs**.
6. Webhook endpoint added and receiving `delivered`.
7. Limits raised (B5) before real traffic exceeds 100/day.
