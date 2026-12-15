# Authentication

Send your API key as a bearer token on every request:

```
Authorization: Bearer ddm_xxxxxxxxxxxx_...
```

## Environments

Each project has a **production** and a **development** environment. A key belongs to exactly one environment and can only see that environment's data. Development is a sandbox: nothing is delivered.

## Scopes

A key carries only the scopes you give it. Grant the minimum.

| Scope                               | Allows                            |
| ----------------------------------- | --------------------------------- |
| `emails:send`                       | Send email                        |
| `emails:read`                       | Read messages, events and usage   |
| `domains:read`, `domains:write`     | List and manage sending domains   |
| `templates:read`, `templates:write` | List, render and manage templates |

A request without the needed scope gets `403`. Keys can be revoked at any time in the dashboard; a revoked key stops working immediately.

## Keep keys secret

Keep keys on your server. Never put one in a browser or mobile app. DdotsMail stores only a hash of your key, so a lost key cannot be recovered, only replaced.
