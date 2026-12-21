#!/usr/bin/env bash
# Read-only: prints the source commit, version and registry digest of every running DdotsMail app container.
# Lines look like: revision <container> sha=<40 hex|unknown> version=<tag> digest=<repo@sha256:...|none>
# No secrets are read: only image labels and digests.
set -uo pipefail
for c in $(docker ps --filter name=ddotmail- --format '{{.Names}}' | sort); do
  img=$(docker inspect -f '{{.Image}}' "$c" 2>/dev/null) || continue
  lbl() { docker image inspect -f "{{ index .Config.Labels \"$1\" }}" "$img" 2>/dev/null; }
  sha=$(lbl org.opencontainers.image.revision)
  case "$sha" in '' | '<no value>') continue ;; esac # postgres, redis and other images without our labels
  ver=$(lbl org.opencontainers.image.version)
  dig=$(docker image inspect -f '{{ if .RepoDigests }}{{ index .RepoDigests 0 }}{{ else }}none{{ end }}' "$img" 2>/dev/null)
  echo "revision $c sha=$sha version=${ver:-unknown} digest=${dig:-none}"
done
