# PROJECT_STATUS

Branch: claude/project-thread-ojxbh2 (local commits only; no push until approved)
Environment: cloud dev container (Node 22.23, pnpm 10.28, Docker 29). Plan targets Node 26 / pnpm 12; engines set to >=22 so both work.

## Decisions in force

D4 VPS untouched in M1 · D5 backups deferred · D6 no ClamAV · D7 tracking off · D8 Stripe at M12 · D9 BASE_DOMAIN=ddotsmail.com (not purchased) · D10 no customer template code.
Versions: latest stable; TS 7 / NestJS 12 fall back to TS 6 / NestJS 11 only if the spike fails (P1).

## Task log

- T1.0 sonnet: done (driver dry-run lists 54 tasks in order)
- T1.1 haiku-role: done. pnpm workspace, Turborepo, tsconfig base, ESLint 10, Prettier, .nvmrc (26), engines >=22.
- T1.2 sonnet: DONE WITH ONE FALLBACK. NestJS 12.6.3 + Fastify, Drizzle 0.45.4, Next 16.5.1, Vitest 5.1.2, Zod 4 all build and test. TypeScript 7.0.2 FAILED: typescript-eslint 8.76.0 throws "does not support TS 7.0" (peer <6.1.0; canary too). Fell back to TS 6.0.3 per pre-approved fallback. Revisit when typescript-eslint supports TS 7.
- T1.3 done: packages/config env schema (BASE_DOMAIN default localhost) + port map, 5 tests.
- T1.4 PARTIAL: compose.dev.yml written, `docker compose -p ddotmail config` valid, ports 127.0.0.1:4510-4513, subnet 172.29.0.0/16. "Services healthy" NOT verified: Docker Hub returned 429 in the cloud sandbox. Verify on D:\Websites\Ddotsmail.
- T1.5 done: api (Nest), worker, gateway (Fastify), dashboard (Next) with /healthz + /readyz; smoke tests pass; built api and dashboard standalone start and answer.
- T1.6 PARTIAL: Dockerfiles (multi-stage, USER node) and .github/workflows/ci.yml written (YAML parses; not pushed). `docker build` NOT run (image pulls blocked). The pnpm deploy and Next standalone steps they rely on were verified outside Docker.
- Full suite at end of M1: lint, typecheck, build, test all green (see report). Waiting for push approval (P2).
- T2.1 sonnet: done. packages/db: Drizzle schema (users/auth_*, organizations, memberships, invitations, projects, environments, api_keys, audit_logs), migrations 0000-0001 (RLS, last-owner trigger, append-only audit_logs), withTenant helper, owner/app/admin roles, throwaway-DB test harness. 11 RLS integration tests pass on real Postgres 16. Tests need TEST_DATABASE_ADMIN_URL (default = compose dev postgres on 4510).
- T2.2 done: Better Auth 1.7.30 (Drizzle adapter, UUIDv7 ids, email+password min 12 chars, verification required, TOTP 2FA, 30-day sessions) mounted at /auth/*. 4 integration tests (verify-before-signin, wrong/short pw, hash stored, TOTP enrol+challenge) on real Postgres. Mailer is an interface (log-only in dev; real delivery after the engine exists).
- T2.3 sonnet: done. packages/shared permission matrix (5 roles x 17 permissions); AccessGuard (global, deny-by-default, non-member=404); routes: orgs, members, projects, environments; RouteRegistry; role x route matrix + 401/404 tests (17 api tests).
- T2.4 done: API keys ddm_<12hex>_<43 b64url>, HMAC-SHA256 with derived pepper, shown once, scopes enum, bound to environment, revoke, expiry, uniform 401. Lookup via SECURITY DEFINER api_key_lookup() (migration 0003) so the app role never gets cross-tenant table access. GET /v1/whoami for keys. 10 key tests.
- T2.5 done: writeAudit(tx,...) in the same transaction as each mutation (org/project/environment/apikey create+revoke), credential-key sanitizer, GET /v1/orgs/:orgId/audit-logs (audit:read). Append-only: app+admin lack UPDATE/DELETE/TRUNCATE, trigger blocks owner too. 5 audit tests.
- T2.6 sonnet: done. Isolation suite generated from RouteRegistry: own-scope leak check + single-id swaps to tenant B for every protected route + B data snapshot unchanged. 4 runs: RLS on; RLS bypassed (app filters alone); planted leaky route is detected; leaky route contained by RLS. Found and fixed: GET environments returned 200 for a foreign projectId (now 404). Write routes must have a SAMPLE_BODIES entry or the suite fails.
- T2.7 done: dashboard pages (sign-in/sign-up/verify/TOTP step, organizations, projects, environments, API keys with show-once token + revoke); same-origin /api/* rewrite to the API (target fixed at build via API_INTERNAL_URL). Playwright e2e (apps/dashboard, pnpm e2e) passes: sign up, verify (flag flipped in DB; mail delivery covered by API tests), sign in, create org+project, create+revoke key, sign out. Needs built api+dashboard and a Postgres (TEST_DATABASE_ADMIN_URL). CI now has a postgres service and runs e2e. turbo passes TEST_DATABASE_ADMIN_URL to tests.
- T2.8 sonnet: done. docs/security/m2-review.md: 6 findings fixed (form-body CSRF vector, origin check, open sign-up switch SIGNUP_ENABLED, cross-tenant 200 on environments, headers, uniform key 401), 10 items logged (L1-L10). Full suite green: lint, typecheck, build, test (10 turbo tasks; api 43 tests, db 11, config 7, shared 6, dashboard 2, worker 1, gateway 1) plus Playwright e2e 1/1.
- M2 COMPLETE. Per the person's standing instruction (2026-12-15 07:30Z: do not wait for approvals; pause only for VPS/deploy/DNS decisions, missing real provider keys, destructive DB actions), work continues on the same branch and PR #1 stays the review surface; main only contains the T1.0 commit.
- T3.1/T3.2/T3.4 done: shared Zod contract (limits, header-injection and forbidden-header rules), engine submitEmail() in one transaction (message, recipients, queued events, outbox, idempotency record), POST/GET /v1/emails (+list cursor, events), problem+json filter, idempotency (replay 200, 422 on different body, concurrent race = one message), env-bound key reads, sandbox envs complete internally (delivered events, no outbox). email_events append-only. Isolation suite extended with messages. 15 email tests.
- T3.3 done: packages/providers: ProviderAdapter interface (ok/transient/permanent), ResendAdapter (idempotency header, timeout, retry-after), reusable runAdapterContract suite (8 tests). Fixtures are SYNTHETIC (modeled on Resend docs); live check with a real key is a queued manual item (P4).
- M3 COMPLETE. Full suite green (11 turbo tasks; api 58 tests). Not yet built: outbox relay and sending worker (M6 per plan), domains/verified-from check (M4/M5), suppressions.
