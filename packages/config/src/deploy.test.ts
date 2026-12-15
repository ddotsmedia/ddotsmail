import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const dir = new URL('../../../deploy/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
type Svc = {
  image?: string;
  container_name?: string;
  ports?: string[];
  mem_limit?: string;
  cpus?: number;
  pids_limit?: number;
  logging?: { options?: Record<string, string> };
  profiles?: string[];
};
const compose = parse(read('compose.prod.yml'), { merge: true }) as {
  name: string;
  services: Record<string, Svc>;
  volumes: Record<string, { name: string }>;
  networks: Record<string, { name: string; ipam: { config: { subnet: string }[] } }>;
};
const services = Object.entries(compose.services);

describe('production compose file (coexistence with the shared host)', () => {
  it('uses the reserved project, network, subnet and prefixes', () => {
    expect(compose.name).toBe('ddotmail');
    expect(compose.networks.ddotmail_net!.name).toBe('ddotmail_net');
    expect(compose.networks.ddotmail_net!.ipam.config[0]!.subnet).toBe('172.29.0.0/16');
    for (const [, v] of Object.entries(compose.volumes)) expect(v.name).toMatch(/^ddotmail_/);
    for (const [name, s] of services) expect(s.container_name, name).toMatch(/^ddotmail-/);
  });
  it('publishes only loopback ports inside 4500-4519', () => {
    for (const [name, s] of services)
      for (const p of s.ports ?? []) {
        const m = /^127\.0\.0\.1:(\d+):\d+$/.exec(p);
        expect(m, `${name}: ${p}`).toBeTruthy();
        const host = Number(m![1]);
        expect(host >= 4500 && host <= 4519, `${name}: ${p}`).toBe(true);
      }
    expect(compose.services.postgres!.ports).toBeUndefined();
    expect(compose.services.redis!.ports).toBeUndefined();
  });
  it('limits every service and rotates its logs', () => {
    for (const [name, s] of services) {
      expect(s.mem_limit, name).toBeTruthy();
      expect(s.cpus, name).toBeGreaterThan(0);
      expect(s.pids_limit, name).toBeGreaterThan(0);
      expect(s.logging?.options?.['max-size'], name).toBeTruthy();
    }
  });
  it('never uses a floating image tag for third-party images', () => {
    for (const [name, s] of services)
      if (s.image && !s.image.startsWith('ddotmail/'))
        expect(s.image, name).not.toMatch(/:latest$|^[^:]+$/);
  });
  it('keeps the migration job out of a plain `up`', () => {
    expect(compose.services.migrate!.profiles).toContain('migrate');
  });
  it('opens public SMTP ports only through the separate override file', () => {
    const o = parse(read('compose.smtp-public.yml')) as {
      services: { gateway: { ports: string[] } };
    };
    expect(o.services.gateway.ports.map((p) => p.split(':')[0]).sort()).toEqual(['465', '587']);
    expect(read('compose.smtp-public.yml')).toContain('DO NOT USE until');
  });
});

describe('deployment files', () => {
  it('.env.example holds no secret values', () => {
    for (const line of read('.env.example').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (!m) continue;
      const value = m[2]!.replace(/\s*#.*$/, '').trim();
      if (/PASSWORD|SECRET|TOKEN|KEY|PASS/.test(m[1]!)) expect(value, m[1]).toBe('');
    }
  });
  it('nginx examples proxy only to the reserved loopback ports and never take over the default server', () => {
    const files = readdirSync(new URL('nginx/', dir)).filter((f) => f.endsWith('.example'));
    expect(files.sort()).toEqual(['api.conf.example', 'app.conf.example', 'docs.conf.example']);
    for (const f of files) {
      const t = read(`nginx/${f}`);
      expect(t).not.toContain('default_server');
      const port = Number(/proxy_pass http:\/\/127\.0\.0\.1:(\d+);/.exec(t)![1]);
      expect(port >= 4500 && port <= 4519).toBe(true);
      expect(t).toContain('nginx -t');
    }
  });
  it('the runbook states the approval gates and the dangerous commands it forbids', () => {
    const r = read('RUNBOOK.md');
    expect(r).toContain('written, not executed');
    expect(r).toContain('APPROVAL');
    expect(r).toMatch(/Never run `docker compose down -v`/);
    expect(r).not.toMatch(/ufw reset\b(?!`)/);
  });
  it('the backup script only touches the ddotmail container and database', () => {
    const b = read('scripts/backup.sh');
    expect(b).toContain('ddotmail-postgres');
    expect(b).not.toMatch(/rm -rf|DROP|dropdb/i);
  });
});
