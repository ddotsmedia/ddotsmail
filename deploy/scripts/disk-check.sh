#!/usr/bin/env bash
# READ-ONLY. Reports disk headroom and how much space DdotsMail's own images and volumes use.
# Exits 1 when the disk is above the alert level, so it can run from cron and alert.
set -u
limit="${DISK_ALERT_PERCENT:-85}"
root="${DOCKER_ROOT:-/var/lib/docker}"
use=$(df --output=pcent "$root" 2>/dev/null | tail -1 | tr -dc '0-9')
echo "disk use of $root: ${use:-?}% (alert at ${limit}%)"
echo "== DdotsMail images (label project=ddotmail)"
docker image ls --filter label=project=ddotmail --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}'
echo "== dangling DdotsMail images"
docker image ls --filter dangling=true --filter label=project=ddotmail --format '{{.ID}} {{.Size}}' | sed 's/^/  /'
echo "== DdotsMail volumes"
docker system df -v 2>/dev/null | grep -E '^ddotmail_|^VOLUME NAME' | head
echo "== DdotsMail container logs"
for c in $(docker ps -a --filter label=project=ddotmail --format '{{.Names}}'); do
  f=$(docker inspect --format '{{.LogPath}}' "$c"); [ -r "$f" ] && du -h "$f" | sed "s|^|  $c |"
done
[ "${use:-0}" -lt "$limit" ]
