# M2 security review (identity, tenancy, access)

Scope: packages/db, packages/shared, apps/api (auth, access, keys, audit, orgs), apps/dashboard. Reviewed by reading code and probing with tests; no external scanner was run.

## Fixed during the review

| #   | Finding                                                                                                                           | Fix                                                                                                                       | Test                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 1   | Fastify/Nest accept form-encoded bodies, the body type cross-site `<form>` posts use (CSRF vector on cookie-authenticated routes) | JSON-only rule for POST/PUT/PATCH/DELETE bodies (415 otherwise)                                                           | security.test.ts           |
| 2   | Cookie-authenticated writes had no explicit origin check                                                                          | Guard rejects non-GET requests whose `Origin` is not the API or dashboard origin                                          | security.test.ts           |
| 3   | Open sign-up would let anyone on the internet create organizations once deployed                                                  | `SIGNUP_ENABLED` (default on in dev, off in production) wired to Better Auth `disableSignUp`                              | config + security tests    |
| 4   | `GET .../projects/:id/environments` answered 200 (empty) for a project of another tenant                                          | Now 404                                                                                                                   | isolation suite (found it) |
| 5   | No security headers                                                                                                               | API: nosniff, no-referrer, `no-store` on /v1 and /auth. Dashboard: nosniff, referrer policy, CSP `frame-ancestors 'none'` | security.test.ts (API)     |
| 6   | Revoked/expired/unknown/wrong-secret API keys could be told apart                                                                 | One 401 for all four                                                                                                      | keys.test.ts               |

## Verified as sound

- RLS: app role is not owner, no BYPASSRLS; no tenant context means empty reads; WITH CHECK blocks cross-tenant writes; context is transaction-local and does not leak across pooled connections; ids are UUID-validated before use (rls.test.ts).
- Composite foreign keys stop cross-tenant references.
- Deny by default: a route without an access rule is rejected; every route is annotated (test); non-members get 404, not 403.
- API keys: 256-bit secret, HMAC-SHA256 with a pepper derived from AUTH_SECRET, constant-time compare, shown once, never returned or audited, lookup through a narrow SECURITY DEFINER function rather than cross-tenant table access.
- Audit log: append-only for app, admin and owner roles (privileges plus trigger, including TRUNCATE); credentials are stripped from metadata.
- SQL: all queries parameterized (Drizzle, `set_config` with bind parameters).
- Passwords: scrypt via Better Auth, min length 12; TOTP secret stored encrypted; sessions 30 days.
- Mass assignment: Zod schemas strip unknown keys. Errors do not echo SQL.

## Logged for later (not fixed in M2)

| #   | Item                                                                                                                                                 | Plan                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | Better Auth rate limiting uses in-memory storage; limits are per process                                                                             | Move to Redis secondary storage when the worker/Redis layer lands (M3)                                                                    |
| L2  | `users` and `auth_*` tables have no RLS; protection is the auth layer only (as designed)                                                             | Keep SQL access paths reviewed; revisit if a second code path touches them                                                                |
| L3  | Platform admin MFA enforcement and an admin surface do not exist yet (`users.is_platform_admin` is a flag only)                                      | Build with MFA step-up before any admin route (M11)                                                                                       |
| L4  | No member management or invitation routes yet; role escalation and last-owner rules are enforced only in the database trigger                        | Add routes with permission checks and audit entries (M5 or earlier if needed)                                                             |
| L5  | Organization suspension is not enforced anywhere yet                                                                                                 | Enforce in send path (M3)                                                                                                                 |
| L6  | API-key principals carry `environmentId` but no data routes exist yet to enforce environment isolation (a production key must not read staging data) | Every M3+ data route must filter by `principal.environmentId`; the isolation suite will be extended with a key-based two-environment pass |
| L7  | No password breach check, no account lockout beyond rate limits                                                                                      | Add haveibeenpwned plugin or equivalent before public launch                                                                              |
| L8  | Production role creation (`ddotmail_owner/app/admin`) and passwords are not scripted; tests create them with a fixed throwaway password              | Write the provisioning script as a deployment document (needs VPS approval to run)                                                        |
| L9  | If `NODE_ENV` is unset in a deployed container the API would use the dev auth secret                                                                 | Dockerfiles set NODE_ENV=production; startup should refuse the dev secret outside development (add in M3 hardening)                       |
| L10 | `pnpm audit`/dependency scanning not wired into CI                                                                                                   | Add in M12 security task                                                                                                                  |
