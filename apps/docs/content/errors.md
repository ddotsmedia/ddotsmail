# Errors and limits

Errors use `application/problem+json`:

```json
{ "status": 422, "code": "validation_error", "message": "subject is required" }
```

Branch on `code`, which is stable; `message` is for people.

| Status | Meaning                                                             |
| ------ | ------------------------------------------------------------------- |
| 400    | Malformed request (bad header, bad cursor).                         |
| 401    | Missing or invalid API key.                                         |
| 403    | The key lacks the needed scope.                                     |
| 404    | Not found, or not yours.                                            |
| 409    | Conflict, such as reusing an idempotency key with a different body. |
| 422    | Valid JSON that failed validation.                                  |
| 429    | Too many requests. Wait for `Retry-After`.                          |
| 5xx    | Our side. Retry with the same idempotency key.                      |

## Quotas

Plan quotas (for example the 100 emails a day and 3,000 a month on Free) answer `429` with `code: "quota_exceeded"`, a `Retry-After` header in seconds, and `scope`, `limit` and `reset_at` in the body. Wait until `reset_at`. Per-second request rate limits are not published yet; treat any other `429` as a signal to back off.

## Common codes

| Code                                                                                | Status | What to do                                            |
| ----------------------------------------------------------------------------------- | ------ | ----------------------------------------------------- |
| `validation_error`                                                                  | 422    | Fix the request; `message` names the field.           |
| `unauthorized`                                                                      | 401    | Check the API key and its environment.                |
| `domain_not_verified`                                                               | 403    | Verify the sender domain, or use a sandbox key.       |
| `account_suspended`                                                                 | 403    | Contact support.                                      |
| `not_found`                                                                         | 404    | The id does not exist or belongs to another project.  |
| `idempotency_conflict`                                                              | 409    | The key was reused with a different body.             |
| `invalid_idempotency_key`                                                           | 400    | Use 1 to 255 printable ASCII characters.              |
| `quota_exceeded`                                                                    | 429    | Wait for `Retry-After`, or upgrade when plans open.   |
| `too_many_domains`, `too_many_templates`, `too_many_endpoints`, `too_many_versions` | 422    | A per-account limit was reached; delete unused items. |

## Retrying safely

Retry `429` and `5xx`. For sends, always retry with the same `Idempotency-Key`; reads and deletes can be retried freely. The SDKs do this for you.

## Pagination

List endpoints take `limit` (1 to 100) and `cursor`, and return `next_cursor` (`null` on the last page).
