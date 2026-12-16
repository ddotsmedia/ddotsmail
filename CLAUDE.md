# DdotsMail — standing context

Resend-like email platform for Ddotsmedia. Repo: github.com/ddotsmedia/ddotsmail.

## Rules

- Never use Opus. Haiku for routine tasks, Sonnet for architecture/security/debugging.
- One task per session; task prompts under 50 lines (see tasks/).
- No push, PR, deploy, VPS/DNS/nginx/UFW changes without explicit approval.
- No destructive DB ops, seeds, resets or env overwrites. Only throwaway dev DBs.
- Test, lint, typecheck every change; commit locally on a feature branch.
- Report failures honestly. Two fix attempts, then stop (P6).
- Keep PROJECT_STATUS.md updated (one cost/result line per task).

## Layout

apps/{api,worker,gateway,dashboard}, packages/config, scripts/driver.mjs, tasks/Txx.md

## Commands

pnpm i --frozen-lockfile | pnpm lint | pnpm typecheck | pnpm test | pnpm build
pnpm turbo run test --filter=<pkg> node scripts/driver.mjs --dry-run

## Read order

PROJECT_STATUS.md, then only the files the task lists.

## Dev ports/network

127.0.0.1:4500-4519, compose project `ddotmail`, subnet 172.29.0.0/16. BASE_DOMAIN env (default localhost).
Paths: repo-relative, forward slashes, LF endings (Windows-safe).
