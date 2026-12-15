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

## Retrying safely

Retry `429` and `5xx`. For sends, always retry with the same `Idempotency-Key`; reads and deletes can be retried freely. The SDKs do this for you.

## Pagination

List endpoints take `limit` (1 to 100) and `cursor`, and return `next_cursor` (`null` on the last page).
