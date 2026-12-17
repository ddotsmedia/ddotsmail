#!/usr/bin/env bash
# Deploys a published image tag of DdotsMail on the VPS and rolls back to the previous tag when health checks fail.
# Idempotent: re-running the same tag changes nothing. Touches only the `ddotmail` compose project.
# Never cleans up images, never removes volumes, never edits another project, and changes only the TAG line of deploy/.env.
# Usage: remote-deploy.sh <tag>
set -euo pipefail
tag="${1:?usage: remote-deploy.sh <tag>}"
[[ "$tag" =~ ^v[0-9][0-9A-Za-z._-]{0,40}$ ]] || { echo "bad tag: $tag" >&2; exit 2; }
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
[ -f deploy/.env ] || { echo "deploy/.env missing: run the manual prepare step first" >&2; exit 1; }

exec 9>/opt/ddotmail/.deploy.lock
flock -n 9 || { echo "another deploy is running" >&2; exit 1; }

prev="$(sed -n 's/^TAG=//p' deploy/.env | head -1)"
min_free_gb="${MIN_FREE_GB:-5}"
free_gb=$(df -BG --output=avail / | tail -1 | tr -dc '0-9')
[ "$free_gb" -ge "$min_free_gb" ] || { echo "only ${free_gb} GB free, need ${min_free_gb}" >&2; exit 1; }

files=(-f deploy/compose.prod.yml)
# The gateway publishes public SMTP ports only through the override; keep it if it is already in use.
if docker port ddotmail-gateway 587 >/dev/null 2>&1; then files+=(-f deploy/compose.smtp-public.yml); fi
C() { docker compose -p ddotmail --env-file deploy/.env "${files[@]}" "$@"; }

services=(api worker dashboard docs)
docker inspect ddotmail-gateway >/dev/null 2>&1 && services+=(gateway)

# The worker delivers mail itself (direct delivery, the default). It stays stopped only when direct delivery is switched
# off and no fallback provider is configured.
val() { sed -n "s/^$1=//p" deploy/.env | head -1; }
if [ "$(val DIRECT_DELIVERY)" = false ] && [ -z "$(val RESEND_API_KEY)$(val SENDGRID_API_KEY)$(val SES_ACCESS_KEY_ID)$(val SMTP_RELAY_HOST)" ]; then
  echo "direct delivery is off and no fallback provider is configured: the worker stays stopped (the API still queues mail)"
  kept=(); for s in "${services[@]}"; do [ "$s" = worker ] || kept+=("$s"); done; services=("${kept[@]}")
  NO_WORKER=1
fi
# Keep the public bounce listener if it is already open.
if docker port ddotmail-worker 4506 2>/dev/null | grep -q ':25$'; then files+=(-f deploy/compose.bounce-public.yml); fi

health() {
  for i in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:4501/healthz >/dev/null 2>&1 \
      && curl -fsS http://127.0.0.1:4501/readyz >/dev/null 2>&1 \
      && curl -fsS http://127.0.0.1:4500/ >/dev/null 2>&1 \
      && curl -fsS http://127.0.0.1:4502/ >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

echo "deploying $tag (current: ${prev:-none})"
# A shell variable beats --env-file, so nothing is written to deploy/.env until the new tag is healthy.
export TAG="$tag"

C pull "${services[@]}"

if docker inspect ddotmail-postgres >/dev/null 2>&1; then
  bash deploy/scripts/backup.sh
  C --profile migrate run --rm migrate node node_modules/@ddotmail/db/dist/migrate-cli.js --status
  C --profile migrate run --rm migrate   # expand-then-contract migrations only; a failure stops the release here
fi

# A failed `up` (for example a mount the host refuses) must not leave the stack stopped: fall through to the rollback.
up_ok=1
C up -d "${services[@]}" || { up_ok=0; echo "docker compose up failed for $tag" >&2; }
[ -z "${NO_WORKER:-}" ] || C stop worker >/dev/null 2>&1 || true

if [ "$up_ok" = 1 ] && health; then
  tmp="$(mktemp deploy/.env.XXXXXX)"
  chmod 600 "$tmp"
  sed "s/^TAG=.*/TAG=$tag/" deploy/.env > "$tmp"
  mv "$tmp" deploy/.env
  echo "deployed $tag, healthy"
  bash deploy/scripts/revision.sh || true
  exit 0
fi

echo "health check failed for $tag" >&2
C ps >&2 || true
if [ -n "${prev:-}" ] && [ "$prev" != "$tag" ] && [ "$prev" != "local" ]; then
  echo "rolling back to $prev" >&2
  export TAG="$prev"
  C up -d "${services[@]}" || true
  if health; then echo "rolled back to $prev, healthy" >&2; else echo "ROLLBACK ALSO UNHEALTHY: needs a person" >&2; fi
fi
exit 1
