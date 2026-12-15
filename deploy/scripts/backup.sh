#!/usr/bin/env bash
# Nightly local pg_dump of the DdotsMail database only. Keeps 3 days. Off-host copies are NOT done (deferred D5).
# Needs: docker, the ddotmail-postgres container. Writes to BACKUP_DIR (default /var/backups/ddotmail).
set -euo pipefail
dir="${BACKUP_DIR:-/var/backups/ddotmail}"
keep_days="${KEEP_DAYS:-3}"
umask 077
mkdir -p "$dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$dir/ddotmail-$stamp.dump"
docker exec ddotmail-postgres pg_dump -U ddotmail_bootstrap -d ddotmail --format=custom --no-owner > "$out.partial"
mv "$out.partial" "$out"
# Prove the file is readable before trusting it.
docker exec -i ddotmail-postgres pg_restore --list < "$out" > /dev/null
find "$dir" -name 'ddotmail-*.dump' -mtime +"$keep_days" -delete
echo "backup ok: $out ($(du -h "$out" | cut -f1))"
