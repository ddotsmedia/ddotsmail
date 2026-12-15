# M11 security review (API docs, SDKs, deployment files)

Scope: OpenAPI export, Node/Python/PHP SDKs, apps/docs, deploy/ (compose, nginx, roles, scripts, runbook), migration CLI, package `files` fields.

## Verified by tests

- OpenAPI is generated from route metadata and the real Zod schemas, and a test compares it with the live route list, so an undocumented API-key route fails CI.
- SDKs retry only when it cannot duplicate work (reads, deletes, verify/publish/render, and sends that carry an idempotency key, which the SDKs generate). The Node SDK runs against the real API in tests; Python and PHP run smoke tests against local servers, including PHP's default HTTP transport.
- Generated SDK files are checked for staleness against `docs/openapi.json`.
- Docs build has no broken links, documents every operation, and contains no script tags.
- Deployment invariants are tested: reserved project, network and subnet, `ddotmail` prefixes, loopback-only host ports inside 4500-4519, memory/CPU/pids limits and log rotation on every service, pinned third-party images, public SMTP ports only in a separate override file, no secret values in `.env.example`, nginx examples with no `default_server`.
- `docker compose config` accepts both compose files offline. `init-roles.sql` ran twice (idempotent) on a throwaway Postgres cluster that was then removed. The migration CLI ran from a `pnpm deploy` bundle (the production layout) against a throwaway database.

## Findings fixed during M11

- Workspace packages had no `files` field, so a packed production bundle could have lacked `dist`; added `files` to every internal package (and `drizzle` for the db package).
- Docker-published ports bypass UFW, so public SMTP ports were moved out of the default compose file into `compose.smtp-public.yml`.

## Logged for later

| #   | Item                                                                                      | Plan                                      |
| --- | ----------------------------------------------------------------------------------------- | ----------------------------------------- |
| L44 | Dockerfiles, compose health and nginx config are unverified (Docker Hub blocked, no host) | Manual items in the runbook               |
| L45 | SDK response types are open objects, not generated models                                 | Generate typed models if customers ask    |
| L46 | No SDK publishing pipeline (npm, PyPI, Packagist); packages are private                   | Add with the product domain and org names |
| L47 | Docs are static HTML with no search or versioning                                         | Later                                     |
| L48 | Redis password appears in the container command line (`docker inspect`)                   | Use a mounted secret file when hardening  |
| L49 | DNS for the product domain does not resolve from the sandbox yet (checked 2026-12-15)     | Re-check after propagation                |
