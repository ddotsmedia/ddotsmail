#!/usr/bin/env node
// Dependency-free load test for POST /v1/emails. Use a SANDBOX environment key: sandbox sends are free,
// skip quotas and never reach a provider. Never point this at production data.
//   node scripts/load/loadtest.mjs --url http://127.0.0.1:4500 --key <token> --from you@verified.dev \
//     --requests 2000 --concurrency 50
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1] ?? 'true']] : a),
      [],
    ),
);
if (args.help || !args.url || !args.key || !args.from) {
  console.log(
    'usage: loadtest.mjs --url URL --key TOKEN --from ADDRESS [--requests 1000] [--concurrency 20] [--max-p95-ms N] [--max-error-rate 0.01]',
  );
  process.exit(args.help ? 0 : 2);
}
const total = Number(args.requests ?? 1000);
const conc = Number(args.concurrency ?? 20);
const lat = [];
const statuses = new Map();
let next = 0;

async function worker() {
  for (;;) {
    const i = next++;
    if (i >= total) return;
    const t0 = performance.now();
    let status = 0;
    try {
      const r = await fetch(`${args.url}/v1/emails`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${args.key}`,
          'content-type': 'application/json',
          'idempotency-key': `load-${process.pid}-${i}`,
        },
        body: JSON.stringify({
          from: args.from,
          to: [`load${i}@example.com`],
          subject: `load ${i}`,
          text: 'load test',
        }),
      });
      status = r.status;
      await r.arrayBuffer();
    } catch {
      status = 0;
    }
    lat.push(performance.now() - t0);
    statuses.set(status, (statuses.get(status) ?? 0) + 1);
  }
}

const start = performance.now();
await Promise.all(Array.from({ length: conc }, worker));
const secs = (performance.now() - start) / 1000;
lat.sort((a, b) => a - b);
const pct = (p) => lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] ?? 0;
const ok = [...statuses].filter(([s]) => s >= 200 && s < 300).reduce((n, [, c]) => n + c, 0);
const errRate = 1 - ok / total;
const report = {
  requests: total,
  concurrency: conc,
  seconds: Number(secs.toFixed(2)),
  rps: Number((total / secs).toFixed(1)),
  p50_ms: Number(pct(50).toFixed(1)),
  p95_ms: Number(pct(95).toFixed(1)),
  p99_ms: Number(pct(99).toFixed(1)),
  error_rate: Number(errRate.toFixed(4)),
  statuses: Object.fromEntries(statuses),
};
console.log(JSON.stringify(report, null, 2));
const maxP95 = args['max-p95-ms'] ? Number(args['max-p95-ms']) : Infinity;
const maxErr = Number(args['max-error-rate'] ?? 0.01);
if (report.p95_ms > maxP95 || errRate > maxErr) process.exit(1);
