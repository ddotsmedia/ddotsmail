# M12 security review: billing, quotas and abuse controls

Scope: plans, subscriptions, invoices, quota enforcement, warm-up caps, abuse detection and suspension, plus a final pass over the whole system. Reviewed 2026-12-15.

## What was checked and the result

| Area                    | Check                                                                                                                                                                                     | Result                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Tenant isolation        | `subscriptions`, `invoices`, `abuse_flags` have RLS; tests show the app role cannot write plans, subscriptions or invoices and cannot read abuse flags                                    | Pass                                        |
| Self-service escalation | A trigger blocks tenants from changing `status`, `suspended_at`, `suspension_reason`, `warmup_exempt`; tested for each column                                                             | Pass                                        |
| Quota bypass            | Check runs inside the submit transaction, before any write; failure rolls back, so the idempotency key is not burned. Replays return the stored result and are not counted twice          | Pass                                        |
| Quota race              | Concurrent submissions of one org were able to read the same count. Fixed with a per-organization advisory transaction lock; a 40-way parallel test with 20 slots left accepts exactly 20 | Fixed (F1)                                  |
| Sandbox                 | Sandbox sends skip quota and are excluded from usage and abuse rates, so they cannot be used to dilute bounce rates                                                                       | Pass                                        |
| Rate dilution           | Abuse rates use real environments only, trailing 7 days, minimum sample 100                                                                                                               | Pass                                        |
| Billing events          | Provider events are applied idempotently; unsigned events are rejected by the provider parser; the Stripe adapter is a stub that cannot make live calls                                   | Pass                                        |
| Suspension              | Suspended orgs get 403 `account_suspended` (API) and 554 (SMTP); suspension and reinstatement write audit entries                                                                         | Pass                                        |
| Error disclosure        | 429 body carries only scope, limit and reset time                                                                                                                                         | Pass                                        |
| Dependencies            | `pnpm audit` clean after pinning `@esbuild-kit/core-utils>esbuild` to ^0.25 (the Dependabot alert was a dev-server issue reached only through better-auth's optional drizzle-kit path)    | Fixed (F2)                                  |
| Secrets                 | Scan of tracked files for provider keys, private keys and tokens found nothing; `.env` files are ignored; deploy `.env.example` holds placeholders                                        | Pass                                        |
| Images                  | Budgets (300 MB server and dashboard, 80 MB docs) are enforced in `images.yml`; no build on the VPS; no global prune                                                                      | Pass in config; real sizes unverified (L50) |

## Fixes made in this review

- F1: advisory lock in `assertCanSend` (see above).
- F2: esbuild override, audit clean.
- F3: 429 and 403 problem bodies now carry their extension fields (`scope`, `limit`, `reset_at`); previously the problem filter dropped them.

## Load testing

`scripts/load/loadtest.mjs` is dependency free and drives `POST /v1/emails` with a sandbox key, reports p50/p95/p99, throughput and status counts, and exits non-zero over a p95 or error-rate limit. The script itself is tested against a local stub server. No run against a real stack has been done in this sandbox (Docker unavailable); the first run belongs with the first deployment.

## Logged for later

| #   | Item                                                                                                                                                 | Plan                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| L52 | No HTTP API or dashboard page for platform admins to review abuse flags; the engine functions exist (`listOpenFlags`, `resolveFlag`, `reinstateOrg`) | Build the admin surface with the staff console            |
| L53 | Plan prices for Pro and Scale are placeholders ($20, $90); Stripe is behind an interface and never called                                            | Set real prices and add the live adapter when keys exist  |
| L54 | No customer-facing page or API for plan and usage; limits are enforced but only visible through error responses                                      | Add plan and usage endpoints with the billing UI          |
| L55 | Complaint rates depend on provider feedback loops being wired to `complained` events; the live check is a manual item                                | Verify with real provider webhooks after deployment       |
| L56 | Load-test numbers do not exist yet                                                                                                                   | Run `loadtest.mjs` against the first deployed sandbox env |
