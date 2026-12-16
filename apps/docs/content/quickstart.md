# Quickstart

1. Sign in to the dashboard, create an organization and a project.
2. Open the project's **development** environment and create an API key. Copy it now: it is shown once.
3. Send a message. The development environment is a sandbox: messages are accepted and tracked but never leave the system, and no verified domain is needed.

```bash
export DDOTMAIL_URL=https://api.ddotsmail.com   # API base URL (optional in the SDKs)
export DDOTMAIL_KEY=ddm_xxxxxxxxxxxx_...    # your API key

curl -X POST "$DDOTMAIL_URL/v1/emails" \
  -H "Authorization: Bearer $DDOTMAIL_KEY" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"from":"Acme <hello@acme.dev>","to":["you@example.com"],"subject":"Hello","text":"It works."}'
```

The answer is `202 Accepted` with the message id. Open **Message logs** in the dashboard to see its timeline.

To send for real, add and verify a domain (see [Domains](domains.html)) and use a key from the **production** environment.
