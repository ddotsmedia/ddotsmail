#!/usr/bin/env bash
# Server-side operations behind the GitHub Actions workflows. Only touches the `ddotmail` compose project, files named
# ddotmail-* and certbot lineages ddotmail-*. It never bulk-cleans images (only the fixed old tags in images-clean-apply), never removes volumes, never overwrites an
# existing .env or another site's file, and never prints a secret (an Actions log of a public repository is public).
# Usage: ops.sh status | images | images-clean-dry | images-clean-apply | netcheck | sites | logs <service> | install <tag> | nginx-http | certs | nginx-ssl | nginx-root | use-root | diag | mailcheck | dkim-init | bounce-open | bounce-close | verify-first | smtp-open | smtp-close
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
verb="${1:?verb}"
# Keep the forced-command entry script in step with the repository (new actions arrive through main, by pull request).
if [ -f /opt/ddotmail/deploy-entry.sh ] && ! cmp -s deploy/scripts/deploy-entry.sh /opt/ddotmail/deploy-entry.sh; then
  install -m 755 -o root -g root deploy/scripts/deploy-entry.sh /opt/ddotmail/deploy-entry.sh && echo "deploy-entry.sh updated"
fi
domain_default=ddotsmail.com
C() { docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml "$@"; }
val() { sed -n "s/^$1=//p" deploy/.env | head -1; }
need_env() { [ -f deploy/.env ] || { echo "deploy/.env missing: run install first" >&2; exit 1; }; }
domain() { local d; d="$(val BASE_DOMAIN)"; echo "${d:-$domain_default}"; }
acme_root=/var/www/ddotmail-acme

nginx_dir() {
  # Capture first: with pipefail, `grep -q` closing the pipe early would make `nginx -T` fail with SIGPIPE.
  local conf
  conf="$(nginx -T 2>/dev/null || true)"
  if grep -qE 'include\s+/etc/nginx/conf\.d/\*\.conf' <<<"$conf"; then echo /etc/nginx/conf.d
  elif grep -qE 'include\s+/etc/nginx/sites-enabled/' <<<"$conf"; then echo /etc/nginx/sites-enabled
  else echo "cannot find the host's nginx include directory" >&2; exit 1; fi
}

# How nginx answers each DdotsMail hostname right now, by Host header on the loopback (HTTP and HTTPS). Read-only.
probe() {
  local dom h
  dom="$(domain)"
  for h in api app docs smtp; do
    printf '%s http=%s https=%s\n' "$h.$dom" \
      "$(curl -s -o /dev/null -m 5 -w '%{http_code} -> %{redirect_url}' -H "Host: $h.$dom" http://127.0.0.1/ || echo down)" \
      "$(curl -sk -o /dev/null -m 5 -w '%{http_code} -> %{redirect_url}' --resolve "$h.$dom:443:127.0.0.1" "https://$h.$dom/" || echo down)"
  done
}
# Read-only: do the host's OTHER live sites still answer? Names and status codes only, by Host header on loopback.
sites() {
  # Read-only: do the host's OTHER live sites still answer? Names and status codes only, by Host header on loopback.
  local dom conf names h
  dom="$(domain)"
  conf="$(nginx -T 2>/dev/null || true)"
  names="$(sed -n 's/^[[:space:]]*server_name[[:space:]]\+\(.*\);.*/\1/p' <<<"$conf" | tr ' ' '\n' | grep -E '^[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$' | grep -v "$dom" | sort -u | head -40)"
  echo "== other sites on this nginx (name, http, https)"
  while read -r h; do
    [ -n "$h" ] || continue
    printf '%s http=%s https=%s\n' "$h" \
      "$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H "Host: $h" http://127.0.0.1/ || echo down)" \
      "$(curl -sk -o /dev/null -m 5 -w '%{http_code}' --resolve "$h:443:127.0.0.1" "https://$h/" || echo down)"
  done <<<"$names"
}
render() { sed "s/<BASE_DOMAIN>/$(domain)/g" "deploy/nginx/$1.conf.example"; }
# First server block only: port 80 with the ACME location.
http_only() { awk '{print} /^}/ {exit}'; }

# Writes a new file, leaves an identical one alone, or stops. Never overwrites different content.
put_new() {
  if [ -e "$1" ]; then
    if cmp -s "$1" "$2"; then echo "unchanged: $1"; return 0; fi
    echo "refused: $1 exists with different content; not overwriting" >&2; return 1
  fi
  install -m 644 "$2" "$1"; echo "wrote $1"
}
# Our own ddotmail-root-* files may be updated; the previous copy is kept in /var/tmp and restored if nginx -t fails.
put_ours() {
  if [ -e "$1" ] && cmp -s "$1" "$2"; then echo "unchanged: $1"; return 0; fi
  if [ -e "$1" ]; then cp -p "$1" "/var/tmp/$(basename "$1").prev"; echo "updating $1"; else echo "new $1"; fi
  install -m 644 "$2" "$1"
}
reload_or_restore() {
  if nginx -t 2>&1; then nginx -s reload && sleep 2 && echo "nginx reloaded"; else
    echo "nginx -t failed: restoring" >&2
    if [ -e "/var/tmp/$(basename "$1").prev" ]; then mv "/var/tmp/$(basename "$1").prev" "$1"; else rm -f "$1"; fi
    nginx -t 2>&1 || true; exit 1
  fi
  rm -f "/var/tmp/$(basename "$1").prev"
}
reload_or_revert() {
  if nginx -t 2>&1; then nginx -s reload && sleep 2 && echo "nginx reloaded"; else
    echo "nginx -t failed: removing the new files" >&2; rm -f "$@"; nginx -t 2>&1 || true; exit 1; fi
}

# --- docker network subnet selection -------------------------------------------------------------------------------
ip2int() { local a b c d; IFS=. read -r a b c d <<<"$1"; echo $(((a << 24) + (b << 16) + (c << 8) + d)); }
cidr_range() { local ip="${1%/*}" bits="${1#*/}" lo size; lo=$(ip2int "$ip"); size=$((1 << (32 - bits))); lo=$((lo / size * size)); echo "$lo $((lo + size - 1))"; }
overlaps() { local al ah bl bh; read -r al ah <<<"$(cidr_range "$1")"; read -r bl bh <<<"$(cidr_range "$2")"; [ "$al" -le "$bh" ] && [ "$bl" -le "$ah" ]; }
# Every IPv4 range already in use on the host (routes and other docker networks), ignoring our own network.
used_ranges() {
  {
    ip -4 route | awk '$1 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\/[0-9]+$/ {print $1 " " $0}' | grep -v -- "dev ${own_bridge:-none} " | awk '{print $1}'
    for n in $(docker network ls --filter driver=bridge -q); do
      [ "$(docker network inspect "$n" -f '{{.Name}}')" = ddotmail_net ] && continue
      docker network inspect "$n" -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' | tr ' ' '\n'
    done
  } | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]+$' | sort -u
}
pick_subnet() {
  local c u free
  for c in 172.29.0.0/16 $(seq -f '10.89.%g.0/24' 1 80); do
    free=1
    while read -r u; do [ -n "$u" ] && overlaps "$c" "$u" && { free=0; break; }; done < <(used_ranges)
    [ "$free" = 1 ] && { echo "$c"; return 0; }
  done
  return 1
}

case "$verb" in
status)
  echo "== time"; date -u +%FT%TZ
  echo "== disk"; df -h / | tail -1
  echo "== memory"; free -m | sed -n 2p
  echo "== ddotmail containers"; docker ps -a --filter name=ddotmail --format '{{.Names}}\t{{.Image}}\t{{.Status}}' || true
  echo "== ddotmail images"; docker images --filter label=project=ddotmail --format '{{.Repository}}:{{.Tag}}\t{{.Size}}' || true
  echo "== ddotmail volumes and network"; docker volume ls --format '{{.Name}}' | grep '^ddotmail' || echo none; docker network ls --format '{{.Name}}' | grep '^ddotmail' || echo none
  echo "== listening: 4500-4519, 465, 587"; ss -ltn | awk 'NR==1 || $4 ~ /:(45[01][0-9]|465|587)$/'
  if [ -f deploy/.env ]; then echo "== release"; echo "TAG=$(val TAG)"; fi
  echo "== revision (source commit and image digest of the running containers)"; bash deploy/scripts/revision.sh || true
  echo "== health"
  for u in 4501/healthz 4501/readyz 4500/ 4502/ 4504/healthz; do
    printf '%s ' "$u"; curl -s -o /dev/null -m 4 -w '%{http_code}\n' "http://127.0.0.1:$u" || echo down
  done
  echo "== nginx"; nginx -t 2>&1 | tail -2; ls /etc/nginx/conf.d /etc/nginx/sites-enabled 2>/dev/null | grep ddotmail || echo "no ddotmail nginx files"
  echo "== how nginx answers our hostnames today (Host header, loopback)"; probe
  echo "== nginx catch-all or redirect rules (file names only)"
  nginx -T 2>/dev/null | awk '/^# configuration file /{f=$4} /default_server|abh\.best/{print f}' | sed 's#.*/##' | sort | uniq -c
  echo "== certificates (ddotmail lineages)"
  for l in ddotmail-web ddotmail-smtp; do
    f=/etc/letsencrypt/live/$l/fullchain.pem
    if [ -f "$f" ]; then echo "$l: $(openssl x509 -enddate -noout -in "$f")"; else echo "$l: none"; fi
  done
  echo "== ufw (smtp rules)"; ufw status 2>/dev/null | grep -E 'ddotmail|^Status' || echo "no ddotmail rules"
  echo "== dns (from this host)"
  dom="$domain_default"; [ -f deploy/.env ] && dom="$(domain)"
  for h in api app docs smtp; do echo "$h.$dom: $(getent hosts "$h.$dom" 2>/dev/null | awk '{print $1}')"; done
  ;;

images)
  # Read-only: DdotsMail images, containers, volumes and network on this host, plus disk use. Never removes anything.
  echo "== disk"; df -h / | tail -1
  echo "== docker disk use (all projects, totals only)"; docker system df 2>/dev/null || true
  echo "== our images: repository:tag, id, created, size (ddotmail* or ghcr.io/ddotsmedia)"
  docker images --format '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.CreatedAt}}\t{{.Size}}' | grep -E '^(ghcr\.io/ddotsmedia/|ddotmail)' || echo none
  echo "== image ids used by any container (name, image, state)"
  docker ps -a --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | grep -E 'ddotmail|ghcr\.io/ddotsmedia' || echo none
  echo "== images labelled project=ddotmail (includes base images such as postgres, redis)"
  docker images --filter label=project=ddotmail --format '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}' || true
  echo "== ddotmail volumes (size)"; docker system df -v 2>/dev/null | awk '/^Local Volumes space usage/{f=1;next} /^Build cache usage/{f=0} f && /^ddotmail/' || true
  echo "== ddotmail networks"; docker network ls --format '{{.Name}}\t{{.Driver}}' | grep '^ddotmail' || echo none
  echo "== saved image archives (docker save tarballs) under /opt/ddotmail only"
  find /opt/ddotmail -maxdepth 4 -type f \( -name '*.tar' -o -name '*.tar.gz' -o -name '*.tgz' -o -name '*.tar.zst' \) -printf '%s bytes\t%TY-%Tm-%Td\t%p\n' 2>/dev/null | head -30 || true
  echo "(end of archive list)"
  echo "== release"; [ -f deploy/.env ] && echo "TAG=$(val TAG)" || echo "no deploy/.env"
  ;;

images-clean-dry | images-clean-apply)
  # Removes ONLY these exact refs: ghcr.io/ddotsmedia/ddotmail-{server,dashboard,docs}:<tag> for the fixed tags below
  # (the old releases; v0.1.12 and v0.1.13 are kept). Skips any ref a container uses or that is not present. No bulk cleanup,
  # no force, no volumes, no networks, nothing outside these names. The dry run only prints.
  old_tags="v0.1.0 v0.1.1 v0.1.2 v0.1.3 v0.1.4 v0.1.5 v0.1.7 v0.1.8 v0.1.9 v0.1.10 v0.1.11"
  in_use="$(docker ps -a --format '{{.Image}}' | sort -u)"
  echo "== disk before"; df -h / | tail -1
  n=0
  for t in $old_tags; do
    for img in server dashboard docs; do
      ref="ghcr.io/ddotsmedia/ddotmail-$img:$t"
      docker image inspect "$ref" >/dev/null 2>&1 || { echo "absent: $ref"; continue; }
      if grep -qx -e "$ref" <<<"$in_use"; then echo "keep (in use): $ref"; continue; fi
      if [ "$verb" = images-clean-apply ]; then docker image rm "$ref" >/dev/null && echo "removed: $ref" && n=$((n + 1)); else echo "would remove: $ref"; n=$((n + 1)); fi
    done
  done
  echo "== count: $n"
  echo "== disk after"; df -h / | tail -1
  echo "== remaining ddotmail images"; docker images --format '{{.Repository}}:{{.Tag}}' | grep '^ghcr.io/ddotsmedia/ddotmail-' | sort -V
  ;;

sites)
  sites
  ;;

netcheck)
  # Read-only: why can containers on ddotmail_net not reach each other? Prints only rules that mention our subnet,
  # DROP/REJECT lines and chain policies.
  echo "== connectivity inside ddotmail_net (throwaway container, removed afterwards)"
  docker run --rm --network ddotmail_net --label project=ddotmail --entrypoint sh postgres:16-alpine -c \
    'nc -zv -w3 postgres 5432 2>&1; nc -zv -w3 redis 6379 2>&1' || true
  echo "== network"; docker network inspect ddotmail_net --format '{{.Driver}} {{range .IPAM.Config}}{{.Subnet}} {{end}}opts={{.Options}}' || true
  echo "== routes for 172.29"; ip route | grep -E '172\.29' || echo none
  echo "== docker firewall backend"; docker info 2>/dev/null | grep -iE 'firewall|Server Version' || true
  echo "== daemon.json keys"; { [ -f /etc/docker/daemon.json ] && grep -oE '"[a-z-]+"[[:space:]]*:' /etc/docker/daemon.json | tr -d '\n'; echo; } || true
  echo "== bridge netfilter"; sysctl net.bridge.bridge-nf-call-iptables net.ipv4.ip_forward 2>&1 || true
  echo "== iptables policies and drops"; iptables -S 2>/dev/null | grep -E '^-P|172\.29|DROP|REJECT' | grep -vE 'ufw-(user|logging)' | head -30 || true
  echo "== DOCKER-USER"; iptables -S DOCKER-USER 2>/dev/null | head -10 || true
  echo "== nft tables"; nft list tables 2>/dev/null | head -10 || true
  echo "== ufw default routed policy"; ufw status verbose 2>/dev/null | grep -iE 'default' || true
  ;;

logs)
  svc="${2:?service}"
  echo "== state"; docker inspect -f 'status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} error={{.State.Error}}' "ddotmail-$svc" 2>&1 || true
  echo "== last 40 log lines (secrets masked)"
  docker logs --tail 40 "ddotmail-$svc" 2>&1 | sed -E 's/((password|passwd|secret|token|api[_-]?key|requirepass)[A-Za-z_]*[=: ]+)[^ ]+/\1***/Ig' || true
  ;;

install)
  tag="${2:?tag}"
  if [ ! -f deploy/.env ]; then
    r() { openssl rand -base64 36 | tr -d '\n/+='; }
    umask 077
    cat > deploy/.env <<ENV
TAG=$tag
NODE_ENV=production
BASE_DOMAIN=$domain_default
API_PUBLIC_URL=https://api.$domain_default
DASHBOARD_PUBLIC_URL=https://app.$domain_default
SIGNUP_ENABLED=true
AUTH_SECRET=$(r)
METRICS_TOKEN=$(r)
POSTGRES_BOOTSTRAP_PASSWORD=$(r)
DB_OWNER_PASSWORD=$(r)
DB_APP_PASSWORD=$(r)
DB_ADMIN_PASSWORD=$(r)
REDIS_PASSWORD=$(r)
SMTP_CERT_DIR=/etc/ddotmail-smtp-certs
PROVIDER_ORDER=direct,resend,ses,sendgrid,smtp
RESEND_API_KEY=
RESEND_WEBHOOK_SECRET=
SENDGRID_API_KEY=
SES_REGION=
SES_ACCESS_KEY_ID=
SES_SECRET_ACCESS_KEY=
SMTP_RELAY_HOST=
SMTP_RELAY_USER=
SMTP_RELAY_PASS=
ENV
    echo "deploy/.env created with fresh secrets (values not shown)"
  else
    echo "deploy/.env already exists: left untouched"
  fi
  free_gb=$(df -BG --output=avail / | tail -1 | tr -dc '0-9')
  [ "$free_gb" -ge 10 ] || { echo "only ${free_gb} GB free" >&2; exit 1; }
  if ! docker ps -a --format '{{.Names}}' | grep -q '^ddotmail-'; then
    if ss -ltn | awk '$4 ~ /:45[01][0-9]$/' | grep -q .; then
      echo "a port in 4500-4519 is already in use; stopping" >&2; ss -ltn | awk '$4 ~ /:45[01][0-9]$/'; exit 1
    fi
  fi
  # Containers on ddotmail_net timed out when another bridge on the host already used 172.29.0.0/16. Pick a range that no other
  # route or docker network uses, record it once in deploy/.env, and recreate only our own network if its range differs.
  if [ -z "$(val DDOTMAIL_SUBNET)" ]; then
    own_bridge=""
    id="$(docker network inspect ddotmail_net -f '{{.Id}}' 2>/dev/null || true)"; [ -n "$id" ] && own_bridge="br-${id:0:12}"
    want="$(pick_subnet)" || { echo "no free subnet found" >&2; exit 1; }
    printf 'DDOTMAIL_SUBNET=%s\n' "$want" >> deploy/.env
    echo "network range chosen: $want"
  fi
  want="$(val DDOTMAIL_SUBNET)"
  cur="$(docker network inspect ddotmail_net -f '{{range .IPAM.Config}}{{.Subnet}}{{end}}' 2>/dev/null || true)"
  if [ -n "$cur" ] && [ "$cur" != "$want" ]; then
    echo "recreating ddotmail_net ($cur -> $want); containers are recreated, volumes are kept"
    C down --remove-orphans
  fi
  C pull postgres redis api
  C up -d postgres redis
  for _ in $(seq 1 40); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' ddotmail-postgres 2>/dev/null)" = healthy ] && break
    sleep 3
  done
  [ "$(docker inspect -f '{{.State.Health.Status}}' ddotmail-postgres)" = healthy ] || { echo "postgres not healthy" >&2; C ps; exit 1; }
  docker exec -i ddotmail-postgres psql -q -U ddotmail_bootstrap -d ddotmail \
    -v owner_pw="'$(val DB_OWNER_PASSWORD)'" -v app_pw="'$(val DB_APP_PASSWORD)'" -v admin_pw="'$(val DB_ADMIN_PASSWORD)'" \
    < deploy/postgres/init-roles.sql > /dev/null
  echo "roles ready"
  C --profile migrate run --rm migrate node node_modules/@ddotmail/db/dist/migrate-cli.js --status
  C --profile migrate run --rm migrate
  C ps
  echo "install done: run the deploy workflow with tag $tag to start the applications"
  ;;

nginx-http)
  need_env; d="$(nginx_dir)"; mkdir -p "$acme_root"; tmp="$(mktemp -d)"
  {
    for n in api app docs; do render "$n" | http_only; done
    cat <<SMTPBLK
server {
    listen 80;
    server_name smtp.$(domain);
    location /.well-known/acme-challenge/ { root $acme_root; }
    location / { return 404; }
}
SMTPBLK
  } > "$tmp/ddotmail-http.conf"
  echo "-- before"; probe
  put_new "$d/ddotmail-http.conf" "$tmp/ddotmail-http.conf"
  reload_or_revert "$d/ddotmail-http.conf"
  echo "-- after (our own server blocks must win over the host's catch-all)"; probe
  ;;

certs)
  need_env; dom="$(domain)"
  mail_flag=--register-unsafely-without-email
  [ -d /etc/letsencrypt/accounts ] && mail_flag=
  for h in api app docs smtp; do
    [ -n "$(getent hosts "$h.$dom" | awk '{print $1}')" ] || { echo "$h.$dom does not resolve yet" >&2; exit 1; }
  done
  # shellcheck disable=SC2086
  certbot certonly --webroot -w "$acme_root" --non-interactive --agree-tos $mail_flag --cert-name ddotmail-web -d "api.$dom" -d "app.$dom" -d "docs.$dom"
  # shellcheck disable=SC2086
  certbot certonly --webroot -w "$acme_root" --non-interactive --agree-tos $mail_flag --cert-name ddotmail-smtp -d "smtp.$dom"
  certdir="$(val SMTP_CERT_DIR)"
  install -d -m 750 -o 1000 -g 1000 "$certdir"
  hook=/etc/letsencrypt/renewal-hooks/deploy/ddotmail-smtp.sh
  if [ ! -e "$hook" ]; then
    install -d /etc/letsencrypt/renewal-hooks/deploy
    cat > "$hook" <<HOOK
#!/bin/sh
# Copies the renewed smtp certificate for DdotsMail only and restarts only its gateway.
[ "\$(basename "\$RENEWED_LINEAGE")" = ddotmail-smtp ] || exit 0
install -m 640 -o 1000 -g 1000 "\$RENEWED_LINEAGE/privkey.pem" "\$RENEWED_LINEAGE/fullchain.pem" "$certdir/"
docker restart ddotmail-gateway >/dev/null 2>&1 || true
HOOK
    chmod 755 "$hook"
  fi
  install -m 640 -o 1000 -g 1000 /etc/letsencrypt/live/ddotmail-smtp/privkey.pem /etc/letsencrypt/live/ddotmail-smtp/fullchain.pem "$certdir/"
  echo "certificates ready"
  ;;

nginx-ssl)
  need_env; d="$(nginx_dir)"; tmp="$(mktemp -d)"
  [ -f /etc/letsencrypt/live/ddotmail-web/fullchain.pem ] || { echo "run certs first" >&2; exit 1; }
  new=()
  for n in api app docs; do
    render "$n" > "$tmp/ddotmail-$n.conf"
    put_new "$d/ddotmail-$n.conf" "$tmp/ddotmail-$n.conf" || { rm -f "${new[@]}"; exit 1; }
    new+=("$d/ddotmail-$n.conf")
  done
  echo "-- before"; probe
  # The port-80 helper file is replaced by the full blocks, which carry the same ACME location. Restore it if the test fails.
  if [ -f "$d/ddotmail-http.conf" ]; then
    mv "$d/ddotmail-http.conf" "$tmp/http.bak"
    if nginx -t 2>&1; then nginx -s reload && sleep 2 && echo "nginx reloaded"; else
      echo "nginx -t failed: reverting" >&2
      rm -f "${new[@]}"; mv "$tmp/http.bak" "$d/ddotmail-http.conf"; nginx -t 2>&1 || true; exit 1
    fi
  else
    reload_or_revert "${new[@]}"
  fi
  echo "-- after"; probe
  ;;

nginx-root)
  # The bare domain serves the dashboard; www and admin redirect (301) to it. app.<domain> keeps working. Own certificate.
  # Only names that resolve to this host are served. Other sites' status codes are recorded before and after.
  need_env; d="$(nginx_dir)"; dom="$(domain)"; tmp="$(mktemp -d)"; names=()
  appip="$(getent ahostsv4 "app.$dom" | awk 'NR==1{print $1}')"
  for h in "$dom" "www.$dom" "admin.$dom"; do
    ip="$(getent ahostsv4 "$h" | awk 'NR==1{print $1}')"
    # Same address as app.<domain> (which is this host) or an address on this machine.
    if [ -n "$ip" ] && { [ "$ip" = "$appip" ] || ip -o -4 addr | grep -q " $ip/"; }; then names+=("$h"); echo "$h: points at this host"; else echo "skipping $h (does not point at this host: same-as-app=$([ "$ip" = "$appip" ] && echo yes || echo no), resolved=$([ -n "$ip" ] && echo yes || echo nothing))"; fi
  done
  [ "${#names[@]}" -gt 0 ] || { echo "none of the names point at this host" >&2; exit 1; }
  [ "${names[0]}" = "$dom" ] || { echo "$dom itself does not point at this host" >&2; exit 1; }
  sn="${names[*]}"; mkdir -p "$acme_root"
  others="${names[*]:1}"
  echo "-- other sites before"; sites > "$tmp/before.txt"; cat "$tmp/before.txt"
  cat > "$tmp/ddotmail-root-http.conf" <<ROOTHTTP
server {
    listen 80;
    server_name $sn;
    location /.well-known/acme-challenge/ { root $acme_root; }
    location / { return 301 https://$dom\$request_uri; }
}
ROOTHTTP
  put_ours "$d/ddotmail-root-http.conf" "$tmp/ddotmail-root-http.conf"
  reload_or_restore "$d/ddotmail-root-http.conf"
  mail_flag=--register-unsafely-without-email
  [ -d /etc/letsencrypt/accounts ] && mail_flag=
  args=(); for h in "${names[@]}"; do args+=(-d "$h"); done
  # shellcheck disable=SC2086
  certbot certonly --webroot -w "$acme_root" --non-interactive --agree-tos $mail_flag --expand --cert-name ddotmail-root "${args[@]}"
  cat > "$tmp/ddotmail-root-ssl.conf" <<ROOTSSL
server {
    listen 443 ssl http2;
    server_name $dom;
    ssl_certificate     /etc/letsencrypt/live/ddotmail-root/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ddotmail-root/privkey.pem;
    client_max_body_size 1m;
    server_tokens off;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    location / {
        proxy_pass http://127.0.0.1:4500;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
}
ROOTSSL
  if [ -n "$others" ]; then
    cat >> "$tmp/ddotmail-root-ssl.conf" <<ROOTSSL2
server {
    listen 443 ssl http2;
    server_name $others;
    ssl_certificate     /etc/letsencrypt/live/ddotmail-root/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ddotmail-root/privkey.pem;
    server_tokens off;
    location / { return 301 https://$dom\$request_uri; }
}
ROOTSSL2
  fi
  put_ours "$d/ddotmail-root-ssl.conf" "$tmp/ddotmail-root-ssl.conf"
  reload_or_restore "$d/ddotmail-root-ssl.conf"
  for h in "${names[@]}"; do
    printf '%s http=%s https=%s\n' "$h" \
      "$(curl -s -o /dev/null -m 5 -w '%{http_code} -> %{redirect_url}' -H "Host: $h" http://127.0.0.1/ || echo down)" \
      "$(curl -sk -o /dev/null -m 5 -w '%{http_code} -> %{redirect_url}' --resolve "$h:443:127.0.0.1" "https://$h/" || echo down)"
  done
  echo "-- other sites after"; sites > "$tmp/after.txt"; cat "$tmp/after.txt"
  if diff -q "$tmp/before.txt" "$tmp/after.txt" >/dev/null; then echo "other sites: identical before and after"; else echo "other sites CHANGED:"; diff "$tmp/before.txt" "$tmp/after.txt" || true; fi
  ;;

use-root)
  # Makes https://<domain> the dashboard's public address: sets two non-secret keys in deploy/.env (a dated copy is kept)
  # and restarts only the api container. app.<domain> stays trusted as an alias. Run after deploying a release that has EXTRA_TRUSTED_ORIGINS.
  need_env; dom="$(domain)"
  cp -p deploy/.env "deploy/.env.bak-$(date +%Y%m%d%H%M%S)"
  setkey() { if grep -q "^$1=" deploy/.env; then sed -i "s|^$1=.*|$1=$2|" deploy/.env; else printf '%s=%s\n' "$1" "$2" >> deploy/.env; fi; }
  setkey DASHBOARD_PUBLIC_URL "https://$dom"
  setkey EXTRA_TRUSTED_ORIGINS "https://app.$dom"
  echo "DASHBOARD_PUBLIC_URL=$(val DASHBOARD_PUBLIC_URL)"; echo "EXTRA_TRUSTED_ORIGINS=$(val EXTRA_TRUSTED_ORIGINS)"
  C up -d --no-deps api
  for i in 1 2 3 4 5 6 7 8; do sleep 5; code="$(curl -s -o /dev/null -m 4 -w '%{http_code}' http://127.0.0.1:4501/healthz || true)"; [ "$code" = 200 ] && break; done
  echo "api healthz: $code"
  [ "$code" = 200 ] || { echo "api did not become healthy: restore the newest deploy/.env.bak-* if needed" >&2; exit 1; }
  ;;

verify-first)
  # Bootstrap only: while no sending provider can deliver the first verification email, lets the very first account
  # finish sign-up. ONLY when exactly one account exists in the whole database it marks that account's email as
  # verified and, while no platform admin exists yet, makes it the platform admin. With two or more accounts it refuses.
  need_env
  pg() { docker exec -e PGPASSWORD="$(val DB_OWNER_PASSWORD)" ddotmail-postgres psql -U ddotmail_owner -d ddotmail -tA -v ON_ERROR_STOP=1 "$@"; }
  n="$(pg -c 'select count(*) from users')"
  echo "accounts in the database: $n"
  [ "$n" = 1 ] || { echo "refused: this step only works while exactly one account exists" >&2; exit 1; }
  mask="$(pg -c "select left(split_part(email,'@',1),1) || '***@' || left(split_part(email,'@',2),1) || '***' from users")"
  if [ "$(pg -c 'select email_verified from users')" = t ]; then echo "the account is already verified"; else
    pg -c "update users set email_verified = true, updated_at = now() where (select count(*) from users) = 1" >/dev/null
    echo "verified the only account: $mask"
  fi
  if [ "$(pg -c "select count(*) from information_schema.columns where table_name = 'users' and column_name = 'is_platform_admin'")" = 1 ] \
     && [ "$(pg -c 'select count(*) from users where is_platform_admin')" = 0 ]; then
    pg -c "update users set is_platform_admin = true, updated_at = now() where (select count(*) from users) = 1" >/dev/null
    pg -c "insert into audit_logs (id, actor_type, action, target_type, target_id, metadata) select gen_random_uuid(), 'system', 'admin.user.platform_admin_granted', 'user', id::text, '{\"via\":\"ops verify-first\"}' from users" >/dev/null
    echo "made it the platform admin: $mask (set up two-factor at /account/security, then open /admin)"
  fi
  ;;

admin-first)
  # Bootstrap only: makes the OLDEST verified account a platform admin, and only while no platform admin exists.
  # With an admin already present it refuses. The admin must still enrol TOTP 2FA before the panel opens.
  need_env
  pg() { docker exec -e PGPASSWORD="$(val DB_OWNER_PASSWORD)" ddotmail-postgres psql -U ddotmail_owner -d ddotmail -tA -v ON_ERROR_STOP=1 "$@"; }
  n="$(pg -c 'select count(*) from users where is_platform_admin')"
  [ "$n" = 0 ] || { echo "refused: a platform admin already exists (grant more from the admin panel)" >&2; exit 1; }
  id="$(pg -c 'select id from users where email_verified and disabled_at is null order by created_at, id limit 1')"
  [ -n "$id" ] || { echo "refused: no verified account yet" >&2; exit 1; }
  pg -c "update users set is_platform_admin = true, updated_at = now() where id = '$id' and not exists (select 1 from users where is_platform_admin)" >/dev/null
  pg -c "insert into audit_logs (id, actor_type, action, target_type, target_id, metadata) values (gen_random_uuid(), 'system', 'admin.user.platform_admin_granted', 'user', '$id', '{\"via\":\"ops admin-first\"}')" >/dev/null
  mask="$(pg -c "select left(split_part(email,'@',1),1) || '***@' || left(split_part(email,'@',2),1) || '***' from users where id = '$id'")"
  echo "platform admin granted to the oldest verified account: $mask (enrol 2FA, then open /admin)"
  ;;

diag)
  # Read-only: why would a DdotsMail name end up on another site? Prints only routing-related directives of other sites
  # (names, listen, default_server, return, map, ssl_certificate paths), never whole files.
  dom="$(domain)"; conf="$(nginx -T 2>/dev/null || true)"; vip="$(getent ahostsv4 "app.$dom" | awk 'NR==1{print $1}')"
  echo "== nginx version"; nginx -v 2>&1
  echo "== files that mention abh.best (routing directives only)"
  awk '/^# configuration file /{f=$4} /abh\.best/{hit[f]=1} {l[NR]=$0; fl[NR]=f} END{for(i=1;i<=NR;i++) if(hit[fl[i]] && l[i] ~ /^[[:space:]]*(server_name|listen|return|rewrite|ssl_certificate|add_header|server[[:space:]]*\{|map|if )/) print fl[i] ": " l[i]}' <<<"$conf" | sed 's/[[:space:]]\+/ /g' | head -60
  echo "== every default_server, wildcard, regex or catch-all server_name (file: directive)"
  awk '/^# configuration file /{f=$4} /(default_server|server_name[[:space:]]+(_|\*|~|\.)|server_name[[:space:]]+"")/{gsub(/[[:space:]]+/," "); print f ": " $0}' <<<"$conf" | head -40
  echo "== http-level map / return"
  awk '/^# configuration file /{f=$4} /^[[:space:]]*(map |geo )/{gsub(/[[:space:]]+/," "); print f ": " $0}' <<<"$conf" | head -10
  echo "== every server block that names $dom (file: server_name / listen)"
  awk -v d="$dom" '/^# configuration file /{f=$4} $0 ~ d && /server_name/{gsub(/[[:space:]]+/," "); print f ": " $0}' <<<"$conf" | head -20
  echo "== direct tests against this host ($vip) with SNI: status, Location, certificate subject"
  for h in "$dom" "www.$dom" "app.$dom" "admin.$dom" "api.$dom" "docs.$dom"; do
    printf '%s\n  http : %s\n' "$h" "$(curl -s -o /dev/null -m 6 --resolve "$h:80:$vip" -w '%{http_code} -> %{redirect_url}' "http://$h/" || echo down)"
    printf '  https: %s\n' "$(curl -sk -o /dev/null -m 6 --resolve "$h:443:$vip" -w '%{http_code} -> %{redirect_url}' "https://$h/" || echo down)"
    printf '  cert : %s\n' "$(echo | timeout 6 openssl s_client -connect "$vip:443" -servername "$h" 2>/dev/null | openssl x509 -noout -subject -enddate 2>/dev/null | tr '\n' ' ')"
  done
  echo "== where the names point (this host's resolver, then 1.1.1.1 and 8.8.8.8 if dig exists)"
  for h in "$dom" "www.$dom" "app.$dom" "admin.$dom"; do
    printf '%s local=%s' "$h" "$(getent ahostsv4 "$h" | awk 'NR==1{print $1}')"
    if command -v dig >/dev/null; then printf ' 1.1.1.1=%s 8.8.8.8=%s' "$(dig +short +time=3 +tries=1 @1.1.1.1 "$h" A | tr '\n' ',')" "$(dig +short +time=3 +tries=1 @8.8.8.8 "$h" A | tr '\n' ',')"; fi
    echo
  done
  ;;

mailcheck)
  # Read-only: can this host deliver mail directly? Outbound port 25 to big receivers, reverse DNS, blocklists, and
  # whether anything already listens on 25. Opens nothing, changes nothing, sends no mail (connects, reads the banner, QUIT).
  ip4="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
  ip6="$(ip -6 route get 2606:4700:4700::1111 2>/dev/null | sed -n 's/.* src \([0-9a-f:]*\).*/\1/p' | head -1)"
  echo "== host"; echo "hostname -f: $(hostname -f 2>/dev/null || hostname)"; echo "ipv4: ${ip4:-none}"; echo "ipv6: ${ip6:-none}"
  echo "== reverse DNS (PTR)"
  for a in $ip4 $ip6; do echo "$a -> $(getent hosts "$a" | awk '{print $2}' | head -1)"; done
  echo "== outbound SMTP banners (port 25 unless noted; 'blocked' = no TCP connection in 8s)"
  smtp_banner() {
    local h="$1" p="$2" out
    out="$(timeout 10 bash -c "exec 3<>/dev/tcp/$h/$p || exit 9; IFS= read -r -t 8 l <&3; printf '%s' \"\$l\"; printf 'QUIT\r\n' >&3" 2>/dev/null | tr -d '\r' | cut -c1-90)" || true
    printf '%-40s %s\n' "$h:$p" "${out:-blocked}"
  }
  for h in gmail-smtp-in.l.google.com alt1.gmail-smtp-in.l.google.com outlook-com.olc.protection.outlook.com mta5.am0.yahoodns.net mx1.mail.icloud.com; do smtp_banner "$h" 25; done
  smtp_banner smtp.gmail.com 587
  echo "== something already listening on port 25 here? (process names only)"
  ss -ltnpH 'sport = :25' 2>/dev/null | sed -n 's/.*users:(("\([^"]*\)".*/\1/p' | sort -u | sed 's/^/listener: /' || true
  ss -ltnH 'sport = :25' 2>/dev/null | grep -q . || echo "nothing listens on 25"
  echo "== ufw rules for 25"; ufw status 2>/dev/null | grep -E '^25(/| )' || echo "no ufw rule for 25"
  echo "== blocklists (this host's resolver; Spamhaus answers 127.255.255.x when it refuses the resolver)"
  if [ -n "$ip4" ]; then
    rev="$(awk -F. '{print $4"."$3"."$2"."$1}' <<<"$ip4")"
    for z in zen.spamhaus.org bl.spamcop.net b.barracudacentral.org psbl.surriel.com bl.mailspike.net dnsbl-1.uceprotect.net dnsbl-2.uceprotect.net ix.dnsbl.manitu.net all.s5h.net; do
      printf '%-26s %s\n' "$z" "$(getent ahostsv4 "$rev.$z" | awk 'NR==1{print "LISTED " $1}' || true)"
    done | sed 's/ $/ clean/'
  fi
  ;;

dkim-init)
  # Creates the platform domain's DKIM key once (never replaced) in the ddotmail_dkim volume, readable by the containers'
  # node user only, and prints the public TXT record to publish. The private key never leaves this host.
  dom="$(domain)"; sel="$(val PLATFORM_DKIM_SELECTOR)"; sel="${sel:-ddotmail}"
  docker volume create --label project=ddotmail ddotmail_dkim >/dev/null
  kv() { docker run --rm -i --label project=ddotmail -v ddotmail_dkim:/k --entrypoint sh postgres:16-alpine -c "$1"; }
  if kv "test -s /k/$dom.pem"; then echo "key exists in volume ddotmail_dkim (left untouched)"; else
    tmp="$(mktemp -d)"; trap 'rm -f "$tmp/k.pem"; rmdir "$tmp" 2>/dev/null' EXIT
    ( umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$tmp/k.pem" 2>/dev/null )
    kv "umask 077; cat > /k/$dom.pem.tmp && chown 1000:1000 /k/$dom.pem.tmp && chmod 400 /k/$dom.pem.tmp && mv /k/$dom.pem.tmp /k/$dom.pem" < "$tmp/k.pem"
    echo "key created in volume ddotmail_dkim"
  fi
  echo "== publish this TXT record"
  printf '%s._domainkey.%s TXT "v=DKIM1; k=rsa; p=%s"\n' "$sel" "$dom" \
    "$(kv "cat /k/$dom.pem" | openssl pkey -pubout -outform DER 2>/dev/null | base64 -w0)"
  echo "restart the api and worker (deploy workflow, same tag) so the worker loads the key"
  ;;

bounce-open)
  # Opens inbound port 25 for the receive-only bounce listener (one UFW rule, then the worker with the public override).
  need_env
  if ss -ltnH 'sport = :25' 2>/dev/null | grep -q . && ! docker port ddotmail-worker 4506 2>/dev/null | grep -q ':25$'; then
    echo "refused: something else already listens on port 25 on this host" >&2; ss -ltnpH 'sport = :25' | sed -n 's/.*users:(("\([^"]*\)".*/listener: \1/p' >&2; exit 1
  fi
  ufw allow 25/tcp comment 'ddotmail bounces'
  docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml -f deploy/compose.bounce-public.yml up -d worker
  sleep 5
  docker ps --filter name=ddotmail-worker --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
  ;;

bounce-close)
  need_env
  C up -d worker
  ufw delete allow 25/tcp || true
  docker ps --filter name=ddotmail-worker --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
  ;;

smtp-open)
  need_env; certdir="$(val SMTP_CERT_DIR)"
  { [ -f "$certdir/fullchain.pem" ] && [ -f "$certdir/privkey.pem" ]; } || { echo "smtp certificate missing: run certs first" >&2; exit 1; }
  ufw allow 587/tcp comment 'ddotmail smtp submission'
  ufw allow 465/tcp comment 'ddotmail smtps'
  docker compose -p ddotmail --env-file deploy/.env -f deploy/compose.prod.yml -f deploy/compose.smtp-public.yml up -d gateway
  sleep 5
  docker ps --filter name=ddotmail-gateway --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
  ;;

smtp-close)
  need_env
  C up -d gateway
  ufw delete allow 587/tcp || true
  ufw delete allow 465/tcp || true
  docker ps --filter name=ddotmail-gateway --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
  ;;

*) echo "unknown verb" >&2; exit 2 ;;
esac
