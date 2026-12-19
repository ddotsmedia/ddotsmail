# Email verification

Check that a person owns an email address: DdotsMail emails a 6-digit code (and optionally a link), and your server confirms it. It uses your existing API key (scope `emails:send`) and the normal send pipeline, so your verified sending domain, quotas, suppressions and delivery logs all apply.

## Flow

1. **Start.** `POST /v1/verifications` with the sender, the address and (optionally) a `link_url`. You get back an `id`. The email goes out within seconds.
2. **User enters the code** in your app, or opens the link (`link_url` with `?token=…` added).
3. **Verify.** From your server call `POST /v1/verifications/verify` with `{ "id", "code" }` or `{ "token" }`. A `200` with `verified: true` and the `address` means it worked.
4. **Resend** if needed: `POST /v1/verifications/{id}/resend` sends a new code and invalidates the old one.

```js
const v = await mail.verifications.start({ from: 'Acme <hello@acme.dev>', to: 'user@example.com' });
// later, when the user types the code:
await mail.verifications.verify({ id: v.id, code: '123456' }); // throws DdotMailError invalid_or_expired
```

Call verify from your backend, never from the browser: the API key must stay secret.

## Rules

- Codes expire after 10 minutes by default (`ttl_seconds`, 60 to 3600).
- Each code allows 5 wrong attempts, then it is dead. A code or token works once.
- Codes and tokens are stored only as keyed hashes and compared in constant time.
- Every failure (wrong code, expired, used, locked, unknown id) returns the same `400 invalid_or_expired`, so answers reveal nothing about an address.
- Rate limits (answer `429` with `Retry-After`): at least 30 seconds between emails to one address, 5 per address per hour, 5 per verification, 60 per API key per minute.
- Each email counts like any other sent email in your usage and quota, and start, resend and verify are written to the audit log.
- The SDK never retries these calls automatically, because a retry could send a second email.

## Template

The email is a simple DdotsMail-branded message with the code, the expiry and an optional button. Set `app_name` to show your product name; the default is the sender domain.
