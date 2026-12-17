# Webhooks

Add an endpoint in the dashboard and choose the events you want. DdotsMail sends a `POST` with a JSON body for each event.

## Events

`queued`, `sent`, `delivered`, `deferred`, `bounced`, `complained`, `opened`, `clicked`, `suppressed`, `failed`.

A `sent` event from direct delivery includes `acceptance` (`destination_accepted` or `accepted_unknown`) in `data`. See [what sent and delivered mean](sending.html#what-sent-and-delivered-mean).

## Payload

Every delivery has the same envelope. `data` carries the message and recipient ids, the address, and event-specific fields (for example the bounce type on `bounced`).

```json
{
  "id": "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed",
  "type": "delivered",
  "created_at": "2026-12-16T10:15:30.000Z",
  "data": {
    "email_id": "6f1c0e2a-...",
    "recipient_id": "a3d2c9e4-...",
    "to": "you@example.com",
    "project_id": "...",
    "environment_id": "..."
  }
}
```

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

Answer with any `2xx` quickly. Other answers and timeouts are retried up to 8 attempts in total, after delays of 30 seconds, 2 minutes, 10 minutes, 1 hour, 3 hours, 6 hours and 12 hours. An endpoint that fails 20 deliveries in a row is disabled and you are told in the dashboard; any success resets the count. Test events and manual replay are not available yet. Endpoint URLs must be public HTTPS addresses; private and internal addresses are refused.
