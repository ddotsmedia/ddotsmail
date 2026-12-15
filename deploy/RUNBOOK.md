# DdotsMail deployment and migration runbook

**Status: written, not executed.** Nothing here has been run on the VPS. Every step marked **APPROVAL** needs the owner's explicit yes first (hard stop P3). The VPS (194.164.151.202) hosts 30+ live Docker projects, so every step is read-only first, then reversible, and nothing existing is touched.

## Ground rules

- Always pass `-p ddotmail` and the files explicitly. Never run `docker compose down -v`, `docker system prune`, `ufw reset`, or `nginx` restart.
- Host ports bind `127.0.0.1` inside 4500-4519 only. The only public ports DdotsMail adds are 465 and 587.
- The host's own Postgres and Redis belong to other apps. DdotsMail uses its own containers on `ddotmail_net` (172.29.0.0/16).
- Log every host-affecting command, with its rollback line, in `PROJECT_STATUS.md`.

Port map (host loopback to container): dashboard 4500 to 4501, API 4501 to 4500, docs 4502 to 8080, worker 4503, gateway health 4504 to 4502, Grafana 4510 and Prometheus 4511 (optional, later). Postgres and Redis publish nothing.

## 1. Preflight (read-only, no approval needed to run, share the output)

```bash
bash deploy/scripts/preflight.sh
```

Check the output against this list before going on: ports 4500-4519 free (TCP and UDP), 465 and 587 free, subnet 172.29.0.0/16 unused, no `ddotmail*` containers, networks or volumes, the hostnames absent from nginx, and enough memory and disk (the plan notes about 7 GB RAM free and 45 GB disk; Postgres, Redis and five Node processes need roughly 3 GB). If anything collides, stop and pick a different value with the owner. Re-run right before step 4.

## 2. Gates

| Step                                                | Needs approval | Why                                  |
| --------------------------------------------------- | -------------- | ------------------------------------ |
| 3 Prepare files and secrets on the server           | yes            | Creates files on a shared host       |
| 4 Create network, volumes, start Postgres and Redis | yes            | First change on the host             |
| 5 Roles and migrations                              | yes            | Schema on a real database            |
| 6 Start app containers                              | yes            | Consumes host memory                 |
| 7 nginx server blocks                               | yes            | Front door of every site on the host |
| 8 DNS records                                       | yes            | Domain not bought yet (D9)           |
| 9 Certificates and SMTP ports                       | yes            | New public ports and firewall rules  |
| 10 Backups cron                                     | yes            | Host cron                            |

## 3. Prepare

1. Choose the domain (`BASE_DOMAIN`) once it has been bought and delegated.
2. On the server, in a new directory (for example `/opt/ddotmail`), clone the repository at a tagged commit.
3. `cp deploy/.env.example deploy/.env`, `chmod 600 deploy/.env`, and fill every value with fresh secrets (`openssl rand -base64 36`). Never reuse a secret from another project. Keep a copy in the owner's password manager: losing `AUTH_SECRET` makes stored webhook secrets unreadable.
4. Set `TAG` in `deploy/.env` to the release tag. **Images are never built on the VPS** (see "Images and disk" below); they are pulled from the registry in step 4.

Rollback: `rm -rf /opt/ddotmail`. No other change was made.

## 4. Network, volumes, data services

Check the disk first: `bash deploy/scripts/disk-check.sh` (read-only). Then pull only what this release needs, one image at a time, watching the disk:

```bash
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml pull postgres redis api dashboard docs
```

(`worker`, `gateway` and `migrate` reuse the `api` image, so nothing extra is downloaded for them.) If the registry is not reachable from the VPS, load an image built elsewhere: `docker save ghcr.io/<owner>/ddotmail-server:<tag> | gzip | ssh <vps> 'gunzip | docker load'`.

```bash
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml up -d postgres redis
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml ps
```

Wait until both are `healthy`. Rollback: `docker compose -p ddotmail ... stop postgres redis` (data volumes stay; removing them needs separate approval).

## 5. Roles and migrations

```bash
docker exec -i ddotmail-postgres psql -U ddotmail_bootstrap -d ddotmail \
  -v owner_pw="'<DB_OWNER_PASSWORD>'" -v app_pw="'<DB_APP_PASSWORD>'" -v admin_pw="'<DB_ADMIN_PASSWORD>'" \
  < deploy/postgres/init-roles.sql
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml --profile migrate run --rm migrate node node_modules/@ddotmail/db/dist/migrate-cli.js --status
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml --profile migrate run --rm migrate
```

The first run of the CLI with `--status` is read-only and lists what would be applied. The migrations create all tables, row-level security, grants and functions; the app role has no BYPASSRLS. Never run `drizzle-kit push`, seeds or resets against this database.

### Migration rules for every later release

1. Take a backup first: `bash deploy/scripts/backup.sh`.
2. Migrations are **expand, then contract**. A release may add tables, columns (nullable or defaulted) and indexes, and must keep working with the previous schema. Dropping or renaming happens one release later, after no running version uses it.
3. Run `--status`, read the pending list, then apply. Migrations run before the new containers start and while the old ones still serve traffic.
4. A failed migration stops the release. Do not hand-edit the migrations table. Fix forward with a new migration, or restore the backup (section 11) with the owner's approval.
5. Roll back an application release by starting the previous image tag; this is safe because of rule 2.

## 6. Start the applications

```bash
docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml up -d api worker dashboard docs
curl -fsS http://127.0.0.1:4501/healthz && curl -fsS http://127.0.0.1:4501/readyz
curl -fsS http://127.0.0.1:4500/healthz && curl -fsS http://127.0.0.1:4502/ >/dev/null && echo docs-ok
```

The gateway is started in step 9, once its certificate exists (it reads the files at startup). Rollback: `docker compose -p ddotmail ... stop <service>`.

## 7. nginx (host front door)

For each of `api`, `app`, `docs`: copy `deploy/nginx/<name>.conf.example` to the host's sites directory under a **new** name (`ddotmail-<name>.conf`), replace `<BASE_DOMAIN>` and the certificate paths, then:

```bash
nginx -t && nginx -s reload
```

Never restart nginx and never edit another site's file. Rollback: delete the one new file, `nginx -t`, `nginx -s reload`. Obtain certificates with the host's existing ACME tooling, for the three hostnames only.

## 8. DNS (after the domain is bought)

`A` records for `api`, `app`, `docs` and `smtp` to 194.164.151.202, **DNS only** (no CDN proxy for `smtp`). Then add each sending customer's SPF, DKIM and return-path records from the dashboard's Domains page. Reverse DNS for the host must be `mail.<domain>` for direct delivery (section 8b).

## 8b. Direct delivery (no third-party provider)

DdotsMail delivers mail itself: the worker looks up each recipient domain's MX, connects on port 25 with EHLO `MAIL_HOSTNAME` (default `mail.<domain>`), uses STARTTLS when offered, DKIM-signs with the sending domain's key, and sets a signed per-recipient Return-Path at `BOUNCE_DOMAIN` (default `bounces.<domain>`). Provider keys (Resend, SES, SendGrid, SMTP relay) are optional fallbacks only. Set `DIRECT_DELIVERY=false` to turn it off.

Checks and setup, all through GitHub Actions:

1. `vps-status` report `mailcheck` (read-only): outbound 25, PTR, blocklists, public DNS records.
2. At the hosting provider (IONOS for 194.164.151.202): ask for outbound port 25 to be unblocked, and set reverse DNS (PTR) of the IP to `mail.<domain>`.
3. `vps-smtp` (or `vps-mail`) action `dkim-init` (YES): creates the key once in the `ddotmail_dkim` volume and prints the `ddotmail._domainkey.<domain>` TXT record for the platform's own mail (account emails).
4. DNS for the platform domain:
   - `mail.<domain>` A 194.164.151.202 (must match the PTR)
   - `spf.<domain>` TXT `v=spf1 ip4:194.164.151.202 -all` (customer domains include it)
   - `<domain>` TXT `v=spf1 ip4:194.164.151.202 include:<mailbox host> -all`
   - `bounces.<domain>` MX 10 `mail.<domain>` and TXT `v=spf1 ip4:194.164.151.202 -all`
   - `_dmarc.<domain>` TXT `v=DMARC1; p=quarantine; rua=mailto:dmarc@<domain>; adkim=s; aspf=r`
   - `ddotmail._domainkey.<domain>` TXT from step 3
   - `<domain>` MX of a mailbox host for `support@`, `dmarc@` (DdotsMail does not host mailboxes)
5. **APPROVAL**: `vps-smtp` action `bounce-open` adds `ufw allow 25/tcp comment 'ddotmail bounces'` and publishes the worker's bounce listener on 25 (`compose.bounce-public.yml`). It refuses if anything else listens on 25. Rollback: `bounce-close`. Without it, synchronous rejections are still recorded and suppressed; only later bounce emails and complaints are missed.
6. Warm up: new IPs get throttled; per-domain caps are built in (`DIRECT_PER_DOMAIN_PER_MINUTE`, tighter for Gmail/Outlook/Yahoo/iCloud). Register the IP with Google Postmaster Tools and Microsoft SNDS/JMRP, and Yahoo CFL with `fbl@bounces.<domain>`.

## 9. SMTP gateway (public ports)

1. Certificate for `smtp.<BASE_DOMAIN>` into `SMTP_CERT_DIR` as `privkey.pem` and `fullchain.pem`, readable by the container user. Renewal hook: copy the new files and `docker restart ddotmail-gateway`.
2. **APPROVAL** per rule, each added individually with a comment: `ufw allow 587/tcp comment 'ddotmail smtp submission'` and `ufw allow 465/tcp comment 'ddotmail smtps'`. Rollback: `ufw delete allow 587/tcp` (and 465). No existing rule is changed.
3. Docker-published ports bypass UFW, so only now add the public override:
   `docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml -f deploy/compose.smtp-public.yml up -d gateway`
4. Test from outside with a real mail client using an SMTP credential created in the dashboard.

## 10. Backups (local only, off-host deferred D5)

Nightly 02:30 via the owner's cron: `30 2 * * * BACKUP_DIR=/var/backups/ddotmail /opt/ddotmail/deploy/scripts/backup.sh >> /var/log/ddotmail-backup.log 2>&1`. Three days are kept because the disk is small. **This is the accepted risk of the temporary host:** an off-host copy becomes mandatory before real customer data or public SaaS use.

## 11. Restore (rehearse in staging first)

```bash
# into a NEW empty database, never over the live one
docker exec ddotmail-postgres createdb -U ddotmail_bootstrap -O ddotmail_owner ddotmail_restore
docker exec -i ddotmail-postgres pg_restore -U ddotmail_bootstrap -d ddotmail_restore --no-owner --role=ddotmail_owner < /var/backups/ddotmail/<file>.dump
```

Check row counts and the migration table, then switch by changing the database name in `deploy/.env` with the owner's approval. Redis is rebuildable: after a restore the worker's outbox relay and stuck-recipient sweep re-queue pending work.

## 12. Moving to the new VPS (planned)

1. Provision the new host (at least 8 vCPU, 32 GB, 400 GB), repeat sections 1 to 7 with the same files and hostnames.
2. Rehearse: restore the latest backup there (section 11) and run the smoke checks below.
3. Cutover window: stop `api`, `gateway` and `worker` on the old host (the queue holds nothing that cannot be replayed), take a final backup, restore it on the new host, start the services, lower DNS TTLs a day earlier, then move the DNS records. Keep the old host stopped but intact for a week.
4. Set up off-host backups on the new host before accepting real customers.

## Images and disk (read before every release)

The VPS has about 45 GB free and serves 30+ other projects, so DdotsMail keeps its footprint small and never cleans globally.

- **Three images, one shared dependency tree.** `ddotmail-server` runs the API, worker, gateway and migrations (only the command differs, so the host stores one copy), `ddotmail-dashboard` is the Next.js standalone build, and `ddotmail-docs` is static files on unprivileged nginx. All use `node:26-alpine` or alpine nginx, multi-stage builds, production-only dependencies pruned of test and build tooling, no sources, no source maps, no type declarations, and a `project=ddotmail` label.
- **Size budgets** live in `deploy/docker/budgets.json` (300 MB server and dashboard, 80 MB docs, uncompressed). CI (`images.yml`) builds each image, fails over budget and prints the sizes in the job summary. A local measurement of the pruned server dependency tree was about 56 MB before the base image.
- **Built in CI, pulled here.** Nothing is built on the VPS. Pushing to GHCR is a manual workflow run with `push=true` after approval. `deploy/compose.build.yml` is only for building on another machine.
- **Logs** rotate in Docker (10 MB x 3 per container).
- **Disk check:** `bash deploy/scripts/disk-check.sh` before and after each release (alert at 85%). Read-only.
- **Cleanup:** `bash deploy/scripts/cleanup-images.sh` shows what would be removed; `--apply` removes only DdotsMail-labelled images that no container uses, keeping the newest two tags (current and previous, so rollback needs no pull). **Never run `docker system prune`, `docker image prune -a` without the label filter, or `docker volume prune` on this host.**
- Postgres and Redis use the small alpine images; check their size with `docker image ls` after the first pull and note it in `PROJECT_STATUS.md`.

## Smoke checks after any deploy

`/readyz` returns ready; send a test email from a sandbox key and see its timeline; `curl -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4501/metrics` shows `ddotmail_` series; Grafana or alert rules from `deploy/observability` load without errors.

## Not verified yet (manual items)

These could not be exercised without Docker Hub access and a real host: image builds of the three Dockerfiles and their real sizes (the pruned server tree was started from a `pnpm deploy` bundle and the API, worker and gateway all answered health checks against a throwaway database), compose health of every service, the migration container path (the same code path was verified against a throwaway database from a `pnpm deploy` bundle), nginx configuration, certificate renewal hooks, SMTP over the public ports with real mail clients, and live provider checks.

## Operating with GitHub Actions (the normal way)

Everything after the one-time key setup runs from the GitHub Actions tab, never by pasted commands. Each workflow is manual (Run workflow) and connects with a deploy-only SSH key. The key's forced command (`deploy/scripts/deploy-entry.sh`) accepts only these actions: `status`, `install <tag>`, `deploy <tag>`, `nginx-http`, `certs`, `nginx-ssl`, `smtp-open`, `smtp-close`. The scripts they run (`ops.sh`, `remote-deploy.sh`) live in the repository and follow `main` by fast-forward only, so a change to them is a reviewed pull request. They touch only the `ddotmail` compose project, files named `ddotmail-*` and certbot lineages `ddotmail-*`. They never remove volumes or images, never overwrite an existing `.env` or nginx file, and never print secrets.

| Workflow      | What it does                                                                                                                      | Gate                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `vps-status`  | Read-only: disk, containers, ports, health, nginx files, certificates, DNS                                                        | none                          |
| `vps-install` | Creates `/opt/ddotmail` files, `deploy/.env` with fresh secrets only if none exists, starts Postgres and Redis, roles, migrations | `production` environment      |
| `deploy`      | Pulls the tag, backs up, migrates, starts the services, checks health, restarts the previous tag on failure                       | `production` environment      |
| `vps-web`     | `nginx-http`, then `certs`, then `nginx-ssl`; `nginx -t` before every reload, new files removed on failure                        | `production` environment      |
| `vps-smtp`    | Opens or closes 465 and 587 (two UFW rules plus the public gateway override); type YES                                            | `production-smtp` environment |

Order for a first install: `vps-status`, `vps-install` (tag `v0.1.0`), `deploy` (same tag), `vps-web` three times (nginx-http, certs, nginx-ssl), `vps-smtp` (open) once SMTP is wanted.

### One-time setup on the VPS (the only manual step)

```bash
install -d /opt/ddotmail && curl -fsSL https://raw.githubusercontent.com/ddotsmedia/ddotsmail/main/deploy/scripts/deploy-entry.sh -o /opt/ddotmail/deploy-entry.sh && chmod 755 /opt/ddotmail/deploy-entry.sh \
&& ssh-keygen -q -t ed25519 -N '' -C ddotmail-github-deploy -f /root/ddotmail_deploy_key \
&& echo "command=\"/opt/ddotmail/deploy-entry.sh\",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-user-rc $(cat /root/ddotmail_deploy_key.pub)" >> /root/.ssh/authorized_keys \
&& echo "----- VPS_SSH_KEY (copy everything between the lines) -----" && cat /root/ddotmail_deploy_key \
&& echo "----- VPS_KNOWN_HOSTS -----" && echo "194.164.151.202 $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)" \
&& rm -f /root/ddotmail_deploy_key /root/ddotmail_deploy_key.pub
```

Rollback: remove the `ddotmail-github-deploy` line from `/root/.ssh/authorized_keys` and delete `/opt/ddotmail/deploy-entry.sh`.

GitHub, repository Settings, Secrets and variables, Actions, new repository secrets: `VPS_HOST` (194.164.151.202), `VPS_USER` (root), `VPS_SSH_KEY` (the private key block including its BEGIN and END lines), `VPS_KNOWN_HOSTS` (the second line printed). Optional: Settings, Environments, `production-smtp`, Required reviewers, for an extra approval click before public ports open.

Secrets generated by `vps-install` stay in `/opt/ddotmail/repo/deploy/.env` (mode 600) and are never printed. The only ones whose loss hurts are `AUTH_SECRET` (stored webhook secrets become unreadable) and the database passwords; the local backups hold the data, not the `.env`.

## Platform admin panel

The admin panel lives at `/admin` on the dashboard (same app, same sign-in). Access needs all of: a platform-admin account, a verified email and TOTP two-factor authentication (set up at `/account/security`). Everyone else gets "Not found".

- First admin: after the deploy that includes the panel, run the **vps-admin** workflow once. It makes the oldest verified account an admin, and only while no admin exists. Further admins are granted from the panel (Users → Make platform admin). Alternatively list emails in `PLATFORM_ADMIN_EMAILS` in `deploy/.env`.
- The forced-command script on the VPS (`/opt/ddotmail/deploy-entry.sh`) is a copy made at key setup. The `admin-first` action is new, so refresh that copy once with the same `curl` line as in the key setup above before running vps-admin.
- The api container now gets `DATABASE_ADMIN_URL` (the existing `ddotmail_admin` role) for admin routes only. Without it the panel answers 503 and nothing else changes.
- Every admin action is written to the audit log (actor type `admin`). Organization deletion is a soft delete that can be restored; user deletion is permanent and refused for sole organization owners.
