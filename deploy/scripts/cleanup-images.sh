#!/usr/bin/env bash
# Removes DdotsMail's OWN unused images only. Dry run unless you pass --apply.
# It keeps every image a container uses and the KEEP newest tags of each DdotsMail image (default 2:
# the running release and the previous one, so a rollback needs no pull).
# It never runs `docker system prune` and never touches an image without the label project=ddotmail,
# because this host serves 30+ other projects.
set -euo pipefail
keep="${KEEP:-2}"
apply=0; [ "${1:-}" = "--apply" ] && apply=1
in_use=$(docker ps -a --format '{{.Image}}' | sort -u)
for repo in $(docker image ls --filter label=project=ddotmail --format '{{.Repository}}' | sort -u); do
  # newest first; skip the first $keep, then skip anything a container uses
  docker image ls "$repo" --format '{{.Repository}}:{{.Tag}} {{.ID}}' | tail -n +"$((keep + 1))" | while read -r ref id; do
    if echo "$in_use" | grep -qx -e "$ref" -e "$id"; then echo "keep (in use): $ref"; continue; fi
    if [ "$apply" = 1 ]; then docker image rm "$id" && echo "removed: $ref"; else echo "would remove: $ref"; fi
  done
done
# Dangling layers that belong to DdotsMail builds only.
if [ "$apply" = 1 ]; then docker image prune -f --filter label=project=ddotmail; else docker image ls --filter dangling=true --filter label=project=ddotmail; fi
