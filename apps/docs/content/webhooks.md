# Webhooks

Add an endpoint in the dashboard and choose the events you want. DdotsMail sends a `POST` with a JSON body for each event.

## Events

`queued`, `sent`, `delivered`, `deferred`, `bounced`, `complained`, `opened`, `clicked`, `suppressed`, `failed`.

## Headers

| Header               | Meaning                                       |
| -------------------- | --------------------------------------------- |
| `ddotmail-id`        | Unique event id. Use it to ignore duplicates. |
| `ddotmail-timestamp` | Unix seconds when the delivery was signed.    |
| `ddotmail-signature` | `t=<timestamp>,v1=<hex>`                      |

## Verifying the signature

The signature is an HMAC-SHA256, keyed with your endpoint's signing secret (`whsec_...`), of `"<timestamp>.<raw body>"`. Verify against the raw bytes of the request, compare in constant time, and reject timestamps older than five minutes.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret, header, rawBody, toleranceSec = 300) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(parts.v1 ?? '', 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}
```

## Delivery

Answer with any `2xx` quickly. Other answers and timeouts are retried with growing delays. An endpoint that keeps failing is disabled and you are told in the dashboard. Endpoint URLs must be public HTTPS addresses; private and internal addresses are refused.
