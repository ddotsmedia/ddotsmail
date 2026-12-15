#!/usr/bin/env bash
# SSH forced command for the GitHub Actions deploy key. Install once, root-owned and not writable by others:
#   install -m 755 -o root -g root deploy/scripts/deploy-entry.sh /opt/ddotmail/deploy-entry.sh
# The key can run only this script, and the script accepts only "deploy <tag>" with a release-looking tag.
set -euo pipefail
read -r verb tag extra <<<"${SSH_ORIGINAL_COMMAND:-}"
if [ "${verb:-}" != "deploy" ] || [ -n "${extra:-}" ] || ! [[ "${tag:-}" =~ ^v[0-9][0-9A-Za-z._-]{0,40}$ ]]; then
  echo "refused: expected 'deploy <tag>' with a tag like v0.1.0" >&2
  exit 2
fi
repo=/opt/ddotmail/repo
# Compose files and scripts follow main, fast-forward only. A diverged checkout fails here instead of being overwritten.
git -C "$repo" fetch --quiet origin main
git -C "$repo" merge --ff-only --quiet origin/main
exec bash "$repo/deploy/scripts/remote-deploy.sh" "$tag"
