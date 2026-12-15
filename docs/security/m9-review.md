# M9 security review (usage, metrics, logs)

Scope: engine usage rollup, packages/observability (redaction, metrics), API and gateway `/metrics`, message logs API, dashboard logs page, deploy/observability files, migration for `usage_records`.

## Verified by tests

- Usage: rollup is idempotent (upsert of the aggregate), sandbox environments are excluded, the app role can only SELECT `usage_records` (admin writes), and reads are tenant-scoped (outsiders get 404).
- Redaction: API keys, bearer tokens, passwords, secrets, cookies and authorization headers are masked in structured log lines, including nested fields and error messages. The gateway now logs through `logLine`.
- Metrics: `/metrics` needs a bearer token compared in constant time; with no token configured, or a wrong one, it returns 404 (no existence leak). Labels are bounded: HTTP uses the route template, never the raw URL, so tenant ids and keys cannot leak or explode cardinality. No metric carries addresses, org ids or message ids.
- Logs API: needs `environment:read`, is RLS-scoped, validates ids as UUIDs (404) and the cursor (400), and is in the two-tenant isolation suite.
- Alert and dashboard files are parsed in CI and may only reference metrics and labels that `createMetrics` defines.
- Dashboard logs page runs in the Playwright flow (sandbox send, then timeline).

## Logged for later

| #   | Item                                                                                                            | Plan                                                 |
| --- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| L35 | No OpenTelemetry SDK or trace propagation; only request id, metrics and structured logs                         | Add OTel exporter when a collector exists on the VPS |
| L36 | Message log shows stored html/text bodies to anyone with `environment:read`                                     | Consider a separate permission or retention in M12   |
| L37 | Alert rules and the dashboard are untested against a real Prometheus and Grafana (no such stack in the sandbox) | Load them on first deploy (manual item)              |
| L38 | Log list has no search or filter by status, recipient or date                                                   | Later UX                                             |
