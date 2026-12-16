# Sending email

`POST /v1/emails` queues a message and answers `202`. Delivery happens in the background and is tracked by [events](webhooks.html).

## Fields

| Field             | Notes                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `from`            | `"Name <addr@domain>"` or an address. The domain must be verified (production).                                                                                                                                                            |
| `to`, `cc`, `bcc` | Arrays of addresses. Up to 50 recipients in total across all three, no duplicates.                                                                                                                                                         |
| `reply_to`        | Up to 5 addresses.                                                                                                                                                                                                                         |
| `subject`         | Required unless you use a template.                                                                                                                                                                                                        |
| `html`, `text`    | At least one is required unless you use a template. Max 1 MB each (UTF-8 bytes).                                                                                                                                                           |
| `headers`, `tags` | Custom headers and `{name, value}` tags.                                                                                                                                                                                                   |
| `template`        | `{ "id": "...", "variables": { ... } }` instead of html and text.                                                                                                                                                                          |
| `stream`          | `transactional` (default) or `marketing`. `marketing` only labels the message in usage reports. DdotsMail is for transactional email: it has no unsubscribe tooling yet and bulk marketing is not allowed (see the acceptable use policy). |
| `scheduled_at`    | ISO 8601 date-time with a timezone, e.g. `2026-12-20T09:00:00Z`. Omit to send now.                                                                                                                                                         |

## Limits

| Item                         | Limit                                  |
| ---------------------------- | -------------------------------------- |
| Recipients (to, cc, bcc)     | 50 in total per message, no duplicates |
| Subject                      | 998 characters                         |
| `html` and `text`            | 1 MB each when sent directly           |
| Template source (html, text) | 512 KB each, per template version      |
| `reply_to`                   | 5 addresses                            |
| Custom headers               | 20 per message                         |
| Tags                         | 10 per message                         |

Attachments are not supported yet. Scheduled messages cannot be cancelled or rescheduled yet: schedule only what you are sure to send.

## Idempotency

Send an `Idempotency-Key` header (1 to 255 printable ASCII characters) with every send. Repeating a request with the same key and body returns the original message with `200` and sends nothing new. The same key with a different body is rejected. The SDKs add a key for you.

## Templates

Create a template with `{{name}}` placeholders, publish a version, then send with `template`. Templates have no logic: only plain placeholders, and values are HTML-escaped. Preview a version with the render endpoint before you publish.

## Suppressions

Addresses that bounced or complained are suppressed automatically. Sending to one is accepted but not delivered, and you get a `suppressed` event.

## Message log

Every message has a timeline in the dashboard (**Environment, Message logs**) and through `GET /v1/emails/{id}` and `GET /v1/emails/{id}/events`.
