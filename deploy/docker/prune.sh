#!/bin/sh
# Shrinks a `pnpm deploy --prod` tree before it is copied into the runtime image.
# Usage: prune.sh <dir>. Removes only build/test tooling that pnpm pulls in through optional peers
# (better-auth lists vitest and next as optional peers), source maps and type declarations.
set -eu
dir="${1:?usage: prune.sh <dir>}"
store="$dir/node_modules/.pnpm"
[ -d "$store" ] || { echo "no $store" >&2; exit 1; }
find "$store" -maxdepth 1 \( -name 'vitest@*' -o -name 'vite@*' -o -name '@vitest*' \
  -o -name 'rolldown@*' -o -name '@rolldown*' -o -name 'lightningcss*' -o -name 'esbuild@*' \
  -o -name '@esbuild*' -o -name 'next@*' -o -name '@next*' -o -name 'playwright*' \
  -o -name '@playwright*' -o -name 'sharp@*' -o -name '@img*' \) -exec rm -rf {} +
find "$dir" \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' \) -type f -delete
# Third-party packages ship their own tests and docs; none of it is needed at run time.
find "$dir/node_modules" -type d \( -name test -o -name tests -o -name __tests__ \) -prune -exec rm -rf {} +
find "$dir" -type f \( -name '*.test.js' -o -name '*.test.mjs' -o -name 'README*' -o -name 'CHANGELOG*' \) -delete
# Dangling links left by the removals are harmless but noisy.
find "$dir/node_modules" -xtype l -delete 2>/dev/null || true
