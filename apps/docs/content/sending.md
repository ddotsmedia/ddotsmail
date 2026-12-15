# Sending email

`POST /v1/emails` queues a message and answers `202`. Delivery happens in the background and is tracked by [events](webhooks.html).

## Fields

| Field             | Notes                                                                           |
| ----------------- | ------------------------------------------------------------------------------- |
| `from`            | `"Name <addr@domain>"` or an address. The domain must be verified (production). |
| `to`, `cc`, `bcc` | Arrays of addresses. Up to 50 recipients in total, no duplicates.               |
| `reply_to`        | Up to 5 addresses.                                                              |
| `subject`         | Required unless you use a template.                                             |
| `html`, `text`    | At least one is required unless you use a template. Max 1 MB each.              |
| `headers`, `tags` | Custom headers and `{name, value}` tags.                                        |
| `template`        | `{ "id": "...", "variables": { ... } }` instead of html and text.               |
| `stream`          | `transactional` (default) or `marketing`.                                       |
| `scheduled_at`    | ISO 8601 time to send later.                                                    |

## Idempotency

Send an `Idempotency-Key` header (1 to 255 printable ASCII characters) with every send. Repeating a request with the same key and body returns the original message with `200` and sends nothing new. The same key with a different body is rejected. The SDKs add a key for you.

## Templates

Create a template with `{{name}}` placeholders, publish a version, then send with `template`. Templates have no logic: only plain placeholders, and values are HTML-escaped. Preview a version with the render endpoint before you publish.

## Suppressions

Addresses that bounced or complained are suppressed automatically. Sending to one is accepted but not delivered, and you get a `suppressed` event.

## Message log

Every message has a timeline in the dashboard (**Environment, Message logs**) and through `GET /v1/emails/{id}` and `GET /v1/emails/{id}/events`.
