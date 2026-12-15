# Domains

You can only send from a domain you have proven you control.

1. Add the domain (dashboard **Domains** or `POST /v1/domains`).
2. Create the DNS records that come back: SPF, DKIM and a return-path record. Each shows its type, host and value.
3. Press **Verify** (or `POST /v1/domains/{id}/verify`). DdotsMail also re-checks automatically.

A domain is `verified` when the required records are in place. If it stops being verified, sends from it are refused until the records are fixed. Sandbox (development) environments do not need a verified domain.

DNS changes can take time to spread; if verification fails right after you add the records, wait and try again.
