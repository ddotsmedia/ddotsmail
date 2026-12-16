#!/usr/bin/env bash
# SSH forced command for the GitHub Actions key. Installed once by hand (see RUNBOOK), root-owned. The key can run only
# the fixed verbs below, with a validated tag where one is needed. Everything else lives in the repo and follows main.
set -euo pipefail
read -r verb arg extra <<<"${SSH_ORIGINAL_COMMAND:-}"
tagre='^v[0-9][0-9A-Za-z._-]{0,40}$'
case "${verb:-}" in
  install | deploy) [[ "${arg:-}" =~ $tagre ]] || { echo "refused: $verb needs a tag like v0.1.0" >&2; exit 2; } ;;
  logs) [[ "${arg:-}" =~ ^(postgres|redis|api|worker|gateway|dashboard|docs)$ ]] || { echo "refused: logs needs a service name" >&2; exit 2; } ;;
  status | images | images-clean-dry | images-clean-apply | netcheck | sites | nginx-http | certs | nginx-ssl | nginx-root | use-root | diag | mailcheck | dkim-init | bounce-open | bounce-close | verify-first | admin-first | smtp-open | smtp-close) [ -z "${arg:-}" ] || { echo "refused: $verb takes no argument" >&2; exit 2; } ;;
  *) echo "refused: unknown action" >&2; exit 2 ;;
esac
[ -z "${extra:-}" ] || { echo "refused: too many arguments" >&2; exit 2; }

repo=/opt/ddotmail/repo
if [ ! -d "$repo/.git" ]; then
  case "$verb" in status | install) git clone --quiet https://github.com/ddotsmedia/ddotsmail.git "$repo" ;; *) echo "not installed yet: run install first" >&2; exit 1 ;; esac
fi
# Scripts and compose files follow main, fast-forward only. A diverged checkout fails here instead of being overwritten.
git -C "$repo" fetch --quiet origin main
git -C "$repo" merge --ff-only --quiet origin/main
if [ "$verb" = deploy ]; then exec bash "$repo/deploy/scripts/remote-deploy.sh" "$arg"; fi
exec bash "$repo/deploy/scripts/ops.sh" "$verb" ${arg:+"$arg"}
