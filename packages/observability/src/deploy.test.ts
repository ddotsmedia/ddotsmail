import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createMetrics } from './metrics.js';

const dir = new URL('../../../deploy/observability/', import.meta.url);
const known = async () => {
  const m = createMetrics();
  const all = await m.registry.getMetricsAsJSON();
  return new Map(
    all.map((x) => [
      x.name,
      m.registry.getSingleMetric(x.name) as unknown as { labelNames?: string[] },
    ]),
  );
};
const used = (expr: string) => [...expr.matchAll(/\bddotmail_[a-z_]+/g)].map((m) => m[0]);
const base = (n: string) => n.replace(/_(bucket|sum|count)$/, '');

describe('observability files', () => {
  it('alerts parse and only use defined metrics and labels', async () => {
    const doc = parse(readFileSync(new URL('alerts.yml', dir), 'utf8')) as {
      groups: { rules: { alert: string; expr: string; labels: { severity: string } }[] }[];
    };
    const rules = doc.groups.flatMap((g) => g.rules);
    expect(rules.length).toBeGreaterThan(3);
    const metrics = await known();
    for (const r of rules) {
      expect(['warning', 'critical']).toContain(r.labels.severity);
      for (const n of used(r.expr)) expect(metrics.has(base(n)), `${r.alert}: ${n}`).toBe(true);
      for (const [, name, labels] of r.expr.matchAll(/(ddotmail_[a-z_]+)\{([^}]*)\}/g)) {
        const defined = (metrics.get(base(name!))?.labelNames ?? []) as string[];
        for (const l of labels!.matchAll(/(\w+)\s*(?:=|!=|=~)/g))
          expect(defined, `${r.alert}: label ${l[1]}`).toContain(l[1]);
      }
    }
  });

  it('the dashboard is valid JSON and only queries defined metrics', async () => {
    const dash = JSON.parse(readFileSync(new URL('grafana-dashboard.json', dir), 'utf8')) as {
      panels: { targets: { expr: string }[] }[];
    };
    const metrics = await known();
    expect(dash.panels.length).toBeGreaterThan(3);
    for (const p of dash.panels)
      for (const t of p.targets)
        for (const n of used(t.expr)) expect(metrics.has(base(n)), n).toBe(true);
  });
});
