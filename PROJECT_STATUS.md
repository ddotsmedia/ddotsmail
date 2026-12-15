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
- T2.1 sonnet: done. packages/db: Drizzle schema (users/auth\_\*, organizations, memberships, invitations, projects, environments, api_keys, audit_logs), migrations 0000-0001 (RLS, last-owner trigger, append-only audit_logs), withTenant helper, owner/app/admin roles, throwaway-DB test harness. 11 RLS integration tests pass on real Postgres 16. Tests need TEST_DATABASE_ADMIN_URL (default = compose dev postgres on 4510).
- T2.2 done: Better Auth 1.7.30 (Drizzle adapter, UUIDv7 ids, email+password min 12 chars, verification required, TOTP 2FA, 30-day sessions) mounted at /auth/\*. 4 integration tests (verify-before-signin, wrong/short pw, hash stored, TOTP enrol+challenge) on real Postgres. Mailer is an interface (log-only in dev; real delivery after the engine exists).
- T2.3 sonnet: done. packages/shared permission matrix (5 roles x 17 permissions); AccessGuard (global, deny-by-default, non-member=404); routes: orgs, members, projects, environments; RouteRegistry; role x route matrix + 401/404 tests (17 api tests).
- T2.4 done: API keys ddm*<12hex>*<43 b64url>, HMAC-SHA256 with derived pepper, shown once, scopes enum, bound to environment, revoke, expiry, uniform 401. Lookup via SECURITY DEFINER api_key_lookup() (migration 0003) so the app role never gets cross-tenant table access. GET /v1/whoami for keys. 10 key tests.
- T2.5 done: writeAudit(tx,...) in the same transaction as each mutation (org/project/environment/apikey create+revoke), credential-key sanitizer, GET /v1/orgs/:orgId/audit-logs (audit:read). Append-only: app+admin lack UPDATE/DELETE/TRUNCATE, trigger blocks owner too. 5 audit tests.
- T2.6 sonnet: done. Isolation suite generated from RouteRegistry: own-scope leak check + single-id swaps to tenant B for every protected route + B data snapshot unchanged. 4 runs: RLS on; RLS bypassed (app filters alone); planted leaky route is detected; leaky route contained by RLS. Found and fixed: GET environments returned 200 for a foreign projectId (now 404). Write routes must have a SAMPLE_BODIES entry or the suite fails.
- T2.7 done: dashboard pages (sign-in/sign-up/verify/TOTP step, organizations, projects, environments, API keys with show-once token + revoke); same-origin /api/\* rewrite to the API (target fixed at build via API_INTERNAL_URL). Playwright e2e (apps/dashboard, pnpm e2e) passes: sign up, verify (flag flipped in DB; mail delivery covered by API tests), sign in, create org+project, create+revoke key, sign out. Needs built api+dashboard and a Postgres (TEST_DATABASE_ADMIN_URL). CI now has a postgres service and runs e2e. turbo passes TEST_DATABASE_ADMIN_URL to tests.
- T2.8 sonnet: done. docs/security/m2-review.md: 6 findings fixed (form-body CSRF vector, origin check, open sign-up switch SIGNUP_ENABLED, cross-tenant 200 on environments, headers, uniform key 401), 10 items logged (L1-L10). Full suite green: lint, typecheck, build, test (10 turbo tasks; api 43 tests, db 11, config 7, shared 6, dashboard 2, worker 1, gateway 1) plus Playwright e2e 1/1.
- M2 COMPLETE. Per the person's standing instruction (2026-12-15 07:30Z: do not wait for approvals; pause only for VPS/deploy/DNS decisions, missing real provider keys, destructive DB actions), work continues on the same branch and PR #1 stays the review surface; main only contains the T1.0 commit.
- T3.1/T3.2/T3.4 done: shared Zod contract (limits, header-injection and forbidden-header rules), engine submitEmail() in one transaction (message, recipients, queued events, outbox, idempotency record), POST/GET /v1/emails (+list cursor, events), problem+json filter, idempotency (replay 200, 422 on different body, concurrent race = one message), env-bound key reads, sandbox envs complete internally (delivered events, no outbox). email_events append-only. Isolation suite extended with messages. 15 email tests.
- T3.3 done: packages/providers: ProviderAdapter interface (ok/transient/permanent), ResendAdapter (idempotency header, timeout, retry-after), reusable runAdapterContract suite (8 tests). Fixtures are SYNTHETIC (modeled on Resend docs); live check with a real key is a queued manual item (P4).
- M3 COMPLETE. Full suite green (11 turbo tasks; api 58 tests). Not yet built: outbox relay and sending worker (M6 per plan), domains/verified-from check (M4/M5), suppressions.
- T4.1 sonnet: done. relayOutbox with FOR UPDATE SKIP LOCKED (8 concurrent relays, 150 rows, each dispatched once), BullMQ queue (job id = idempotent enqueue), backoff on enqueue failure.
- T4.2 sonnet: done. packages/shared recipient state machine with fast-check property tests; packages/engine processMessage (atomic claim, one grouped provider call, stable idempotency key msg-<id>, attempts log, per-recipient events, message roll-up).
- T4.3 sonnet: done. Retry 30s/2m/10m/1h/4h with +-20% jitter, Retry-After floor, max 6 attempts or 24h; circuit breaker (fake-clock tests; open circuit does not consume an attempt); stuck sweep; crash-loop cap (a message that keeps killing workers fails after 6 attempts). Bug found by tests and fixed: attempt_no collided after circuit_open (now a log sequence).
- T4.4 done in M3 (idempotency keys on the API: replay, 422 mismatch, race test).
- T4.5 sonnet: done. Chaos suite on real Postgres + Redis/BullMQ: crashes after claim, before provider and after provider accepted; Redis FLUSHALL mid-run; brutal crash rate. No loss, one real delivery per message, stable key, one sent event per recipient. LIMITATION: crashes are injected in-process at fault points (no OS-level kill -9 of a child process); exactly-once EFFECT depends on the provider honouring Idempotency-Key (Resend does for 24h).
- Worker app now runs relay (1s), due-scan (5s), sweep (60s) and the BullMQ consumer with /readyz checking DB + Redis. Dev uses a local simulator unless RESEND_API_KEY is set; production refuses to start without it. Worker needs DATABASE_ADMIN_URL (ddotmail_admin role, BYPASSRLS).
- M4 COMPLETE. Suite: 14 turbo tasks green (engine 20, api 58, shared 22, worker 4, providers 8, db 11, config 7). CI now has a Redis service.
- T5.1 sonnet: done. applyEvent (dedupe, append, replay-based state change, message roll-up, auto-suppress, webhook fan-out in one tx), pure replayState projector, rebuild test (rebuilt states equal live states). NOT done: table partitioning (logged L13).
- T5.2 sonnet: done. POST /webhooks/resend: Svix signature over the raw body, 5 min replay window, per-delivery dedupe, 404 when no RESEND_WEBHOOK_SECRET, unknown provider id -> 404 (provider retries). Tests: forged, tampered, stale, replayed. Fixtures are synthetic, live check with a real Resend webhook is a queued manual item.
- T5.3 sonnet: done. Endpoint CRUD (secret shown once, AES-256-GCM sealed), signed deliveries (DdotMail-Signature t=,v1=), SSRF-safe sender (resolve + pin + no redirects + caps), worker delivery loop with SKIP LOCKED, backoff over ~24h, auto-disable. SSRF corpus and signature vectors in tests.
- T5.4 sonnet: done. Suppressions (auto on hard bounce/complaint; manual add/remove audited), enforced at submit and again at send time.
- T5.5 sonnet: done. docs/security/m5-review.md (L11-L18 logged).
- T6.1 sonnet: done. domains + domain_dns_records (RLS), register returns SPF/DKIM/ownership/DMARC records, per-domain RSA-2048 DKIM sealed at rest, project and API-key (/v1/domains) routes, audit.
- T6.2 sonnet: done. checkDomain with injectable resolver (inconclusive lookups never flip status, 72h give-up, 6h verified recheck), worker recheck loop. Real DNS not exercised (needs a domain you control; queued manual item).
- T6.3 sonnet: done. Send gate on verified domain/subdomain of the project, one org per verified name (unique index + checker). docs/security/m6-review.md (L19-L23).
- M6 COMPLETE. 14 turbo tasks green (engine 126, api 84). One timing flake in chaos.test.ts under full parallel load, passed on reruns (L23).
- T7.1 sonnet: done. apps/gateway SMTP: STARTTLS (587-style) + implicit TLS (465-style) listeners, AUTH PLAIN/LOGIN only after TLS, credential lookup via SECURITY DEFINER fn, MAIL FROM/header domain checks, limits, MIME -> same submitEmail as the API (moved to packages/engine). Dev ports SMTP_SUBMISSION_PORT 4504, SMTP_TLS_PORT 4505; TLS key/cert files required (SMTP_TLS_KEY_FILE/CERT_FILE).
- T7.2 sonnet: done. smtp_credentials (RLS), create/list/revoke API (apikey permissions, password shown once), dashboard: SMTP section on the environment page, project domains page with DNS records and Check now.
- T7.3 sonnet: done. Relay, plaintext-AUTH, brute-force, spoofing, injection, malformed MIME, limits, idle and connection-cap tests (15 gateway tests). docs/security/m7-review.md (L24-L30). Real mail-client interop and the live TLS cert are queued manual items.
- M7 COMPLETE.
- T8.1 sonnet: done. templates/template_versions (immutable versions, RLS), session and API-key routes (templates:read/write scopes), publish, render preview, send with {template:{id,variables}} (validated; messages keep template_version_id).
- T8.2 sonnet: done. Customer templates = closed {{name}} grammar (packages/shared, property-tested); packages/templates = first-party React Email (invite, verify_email) with snapshots. Not yet wired into auth mail (L31).
- T8.3 sonnet: done. Dashboard templates page (create, sandboxed iframe preview, publish); Playwright flow extended and passing locally.
- M8 COMPLETE. docs/security/m8-review.md (L31-L34).
- T9.1 sonnet: done. usage_records, idempotent rollup (sandbox excluded), usage API (org and key), worker loop.
- T9.2 sonnet: done. packages/observability (redaction, Prometheus metrics), bearer-gated /metrics on api, worker, gateway; SMTP counters. No OTel traces (L35).
- T9.3 sonnet: done. Message logs API (cursor list, recipient timeline with attempts), dashboard page, Playwright flow extended.
- T9.4 sonnet: done. deploy/observability alerts.yml and Grafana dashboard; CI test validates metric and label names.
- M9 COMPLETE. docs/security/m9-review.md (L35-L38).
- T10.1 sonnet: done. Shared contract suite already covered Resend; now runs against all adapters.
- T10.2 sonnet: done. SES v2 adapter with in-house SigV4 (AWS test vector passes).
- T10.3 sonnet: done. SMTP relay adapter (STARTTLS required, deterministic Message-ID).
- T10.4 sonnet: done. SendGrid adapter.
- T10.5 sonnet: done. ProviderRouter (definite-reject failover only, per-provider circuits), attempt log names real provider, findPossibleDuplicates, outage simulation tests, worker wiring and env.
- M10 COMPLETE. docs/security/m10-review.md (L39-L43).
- T11.1 sonnet: done. OpenAPI 3.1 generated from route metadata and the real Zod schemas (docs/openapi.json, drift-tested against the live route list); @ddotmail/node SDK (retries only when safe, auto idempotency key) tested against the real API.
- T11.2 sonnet: done. scripts/gen-sdks.mjs generates Python (stdlib only) and PHP clients from docs/openapi.json (retry rules from x-retry-safe); smoke tests with a local stub server and PHP's built-in server; staleness check in the test run.
- T11.3 sonnet: done. apps/docs static site (guides plus API reference generated from OpenAPI, with samples), link and coverage tests.
- T11.4 sonnet: done (files only, nothing executed). deploy/compose.prod.yml, compose.smtp-public.yml, nginx examples, init-roles.sql, backup and preflight scripts, RUNBOOK.md with approval gates; migration CLI in packages/db; invariants tested.
- M11 COMPLETE. docs/security/m11-review.md (L44-L49).
- M11 follow-up (owner request: no large images on the VPS): one shared server image for api/worker/gateway, pruned deps (716 MB to 56 MB tree), size budgets and CI check (images.yml), pull-not-build compose, disk-check and label-only cleanup scripts, runbook section 'Images and disk'. M12 must keep these budgets and add the image-size check to the final review.
- T12.1 plans, subscriptions, invoices, quotas, warm-up caps, billing interface (Stripe stub, fake provider): tests pass (engine 152, api 111, db 16).
- T12.2 abuse controls: 7-day bounce/complaint thresholds (warn 5%/0.1%, suspend 10%/0.3%, min sample 100), auto-suspend with audit, reinstate/resolve, worker loop every 5 min; 9 tests pass.
- T12.3 sonnet: done. docs/security/m12-review.md (F1 quota race lock, F2 esbuild audit fix, F3 problem extensions; L52-L56), scripts/load/loadtest.mjs with tests, secret scan clean. M12 COMPLETE.
- CI fix: node:26 images have no corepack; Dockerfiles now install pnpm 10.28.0 with npm (images job failure on a57c52f).
- Deploy workflow (manual dispatch, SSH forced command, health check, auto rollback): .github/workflows/deploy.yml, deploy/scripts/{deploy-entry,remote-deploy}.sh, RUNBOOK section added.
- Ops via GitHub Actions only: ssh forced-command verbs (status, install, deploy, nginx-http, certs, nginx-ssl, smtp-open/close), workflows vps-\*.yml, ops.sh; RUNBOOK rewritten; only the key bootstrap is manual.
- Compose: postgres and redis run without no-new-privileges (entrypoint exec failed with 'operation not permitted' on the VPS); redis also gets CHOWN.
- Compose: no-new-privileges removed everywhere (breaks container entrypoints on the VPS). ops.sh: nginx probe by Host header in status, nginx-http and nginx-ssl (before/after).
- vps netcheck report (container networking and firewall rules mentioning our subnet) after migrate ETIMEDOUT between containers on ddotmail_net.
- Network: ddotmail_net subnet is now DDOTMAIL_SUBNET (default 172.29.0.0/16); install picks a free range when another bridge already routes 172.29 (found on the VPS: two bridges with 172.29.0.0/16, container traffic timed out).
- Env: blank values count as unset (compose passes KEY=); worker stays stopped until a sending provider is configured; ssh action retries connection failures. Needs image v0.1.1.
- ops.sh: nginx_dir no longer fails intermittently (pipefail + grep -q SIGPIPE); wait 2s after reload before probing. VPS state 2026-12-15: v0.1.1 deployed healthy, certs issued, port-80 blocks live, HTTPS blocks pending.
- nginx-ssl: host nginx is older (no 'http2 on'); templates use 'listen 443 ssl http2' (PR 15)
- vps-status 'sites' report: read-only probe of other live sites (names + codes) (PR 16)
- vps-web step nginx-root: root/www/admin names get 302 to app + own cert, other-site snapshot before/after (PR 17)
- nginx-root: names that resolve like app.<domain> are served; own root files updatable with restore; --expand cert (PR 18)
- Root domain serves the dashboard: EXTRA_TRUSTED_ORIGINS (strict exact https origins), nginx-root serves root, www/admin 302 to root, use-root verb (PR 19)
- vps-account workflow (verify-first): verifies the only account while no mail provider exists; refuses with 2+ accounts (PR 21)
- vps-status 'diag': read-only routing diagnosis (abh.best catch-all, SNI tests, public resolvers) (PR 20)
- Public landing page at / (hero, features, code sample, pricing, CTA, footer); app pages moved to an (app) route group, URLs unchanged; /sign-in?mode=sign-up opens sign-up. Dashboard lint/typecheck/test/build pass. No nginx change needed (root already proxies to the dashboard).
- Brand renamed to DdotsMail in user-facing text (site, dashboard, docs, emails, SMTP banner, 2FA issuer, API title, SDK descriptions, ops comments). Technical ids (packages, images, env vars, DB, compose, SDK class names, headers, alert/metric names) unchanged. Lint/typecheck/build pass; tests pass except db migrate-cli (same failure on main, local Postgres auth).
- Public pages (thread: pages from similar sites): features, pricing (compare + FAQ, no invented prices), changelog, status (live API readyz), about, contact (CONTACT_EMAIL, default support@<base>), security, draft legal templates (privacy, terms, AUP), sitemap.xml, robots.txt; shared site header/footer. Dashboard tests 12 pass.
- Dashboard features (same thread): GET /v1/orgs/:orgId/plan (plan, allowance used period/today, suspension; org:read), org tabs with Plan and usage (meters + 30-day chart), Suppressions (add/filter/remove), Members (read-only; no invite API yet), Audit log; Webhooks section on environment page (secret shown once, delete). api 112 tests, dashboard 13 unit + 2 e2e pass. Not done: invitations UI (no API), platform-admin abuse UI (L52, needs an admin auth model).
- Docs: docs/guides/suqly-verification-emails.md (integration guide for suqly.com verification emails, lists production blockers B1-B8) (PR 24)
- Platform admin panel (PRs 25 + 26): `/v1/admin/*` behind a platform-admin rule (users.is_platform_admin or verified PLATFORM_ADMIN_EMAILS, TOTP required, non-admins 404, separate small BYPASSRLS pool, 503 without DATABASE_ADMIN_URL); users, orgs (suspend, limits/plan/warm-up overrides, soft delete/restore), domains recheck, key revoke, email logs, bounces/complaints/suppressions, abuse flags, webhooks health, stats, queue, settings (runtime signup switch, announcement), plan editing, platform audit log; additive migrations 0021-0022; dashboard /admin (13 pages) and /account/security (2FA enrolment); bootstrap via vps-admin workflow (admin-first verb). api 135, engine 164, dashboard 14 unit + 4 e2e pass. Closes L52/L53 (prices are editable; public pricing text unchanged).
- Auth email fix (PR after 26): verification and password-reset emails were only logged (logMailer), never sent. API now sends them through the configured providers in PROVIDER_ORDER (from AUTH_EMAIL_FROM, default DdotsMail <no-reply@BASE_DOMAIN>); /v1/platform/status reports emailDelivery. Dashboard: verify screen with Resend and a clear "email not set up" warning, verified=1 confirmation, sign-in redirects when already signed in, nav shows Sign in or Sign out by session. vps-account (verify-first) now also makes the single account the platform admin. api 137, dashboard 14 unit + 5 e2e pass.
