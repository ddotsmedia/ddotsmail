import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const dir = new URL('../../../deploy/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
type Svc = {
  image?: string;
  build?: unknown;
  command?: string[];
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
    expect(compose.networks.ddotmail_net!.ipam.config[0]!.subnet).toContain(
      '${DDOTMAIL_SUBNET:-172.29.0.0/16}',
    );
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
      if (s.image && !s.image.includes('ddotmail-'))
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

  it('pulls images instead of building on the VPS, and shares one server image', () => {
    for (const [name, s] of services) expect(s.build, name).toBeUndefined();
    const server = new Set(
      ['api', 'worker', 'gateway', 'migrate'].map((n) => compose.services[n]!.image),
    );
    expect(server.size).toBe(1);
    expect([...server][0]).toContain('ddotmail-server:');
    expect(compose.services.worker!.command![1]).toContain('@ddotmail/worker');
    expect(compose.services.gateway!.command![1]).toContain('@ddotmail/gateway');
  });
});

describe('image size discipline', () => {
  const root = new URL('../../../', import.meta.url);
  const rootRead = (f: string) => readFileSync(new URL(f, root), 'utf8');
  it('every runtime stage is small, labelled and unprivileged', () => {
    for (const f of [
      'deploy/docker/server.Dockerfile',
      'apps/dashboard/Dockerfile',
      'apps/docs/Dockerfile',
    ]) {
      const t = rootRead(f);
      const runtime = t.slice(t.lastIndexOf('AS runtime'));
      expect(t, f).toMatch(/--filter @ddotmail\/[a-z]+\.\.\./);
      expect(runtime, f).toContain('LABEL project=ddotmail');
      expect(runtime, f).not.toMatch(/COPY \. \./);
      expect(runtime, f).not.toMatch(/pnpm install|apt-get|apk add/);
      expect(t, f).toMatch(/alpine/);
    }
    expect(rootRead('deploy/docker/server.Dockerfile')).toContain('prune.sh');
    expect(rootRead('deploy/docker/server.Dockerfile')).toContain('USER node');
  });
  it('has a build context filter that drops tests, tooling and secrets', () => {
    const t = rootRead('.dockerignore');
    for (const e of ['**/node_modules', '.git', '**/*.test.ts', '**/.env', 'sdks', 'tasks'])
      expect(t).toContain(e);
  });
  it('CI fails over the size budget and only pushes when asked by hand', () => {
    const wf = parse(rootRead('.github/workflows/images.yml')) as {
      on: Record<string, unknown>;
      jobs: { build: { steps: { name?: string; if?: string; run?: string }[] } };
    };
    const budgets = JSON.parse(rootRead('deploy/docker/budgets.json')) as Record<string, unknown>;
    for (const k of ['server', 'dashboard', 'docs']) expect(budgets[k]).toBeLessThanOrEqual(300);
    const steps = wf.jobs.build.steps;
    expect(steps.find((s) => s.name === 'Size budget')!.run).toContain('test "$mb" -le "$budget"');
    expect(steps.find((s) => s.name?.startsWith('Push'))!.if).toContain('workflow_dispatch');
    expect(Object.keys(wf.on)).not.toContain('push');
  });
  it('cleanup never prunes globally', () => {
    for (const f of ['scripts/cleanup-images.sh', 'scripts/disk-check.sh']) {
      const t = read(f).replace(/^\s*#.*$/gm, '');
      expect(t, f).not.toMatch(/system prune|volume prune|image prune -a/);
    }
    expect(read('scripts/cleanup-images.sh')).toContain('label=project=ddotmail');
    expect(read('scripts/cleanup-images.sh')).toContain('--apply');
    expect(read('RUNBOOK.md')).toContain('Never run `docker system prune`');
  });
  it('the deploy workflow is manual only and the deploy scripts stay inside the ddotmail project', () => {
    const wf = parse(rootRead('.github/workflows/deploy.yml')) as { on: Record<string, unknown> };
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    const remote = read('scripts/remote-deploy.sh');
    const entry = read('scripts/deploy-entry.sh');
    const ops = read('scripts/ops.sh');
    for (const t of [remote, entry, ops, rootRead('.github/workflows/deploy.yml')]) {
      expect(t).not.toMatch(/prune|down -v|--volumes|rm -rf|git (reset|push|checkout)/);
    }
    expect(remote).toContain('docker compose -p ddotmail');
    expect(remote).toContain('rolling back to');
    expect(entry).toContain('--ff-only');
    expect(entry).toContain('^v[0-9]');
    expect(read('RUNBOOK.md')).toContain('command=\\"/opt/ddotmail/deploy-entry.sh\\"');
  });
  it('every VPS workflow is manual only, uses the forced-command action and the verbs match the entry script', () => {
    const names = [
      'deploy',
      'vps-install',
      'vps-status',
      'vps-logs',
      'vps-web',
      'vps-smtp',
      'vps-account',
    ];
    for (const n of names) {
      const wf = parse(rootRead(`.github/workflows/${n}.yml`)) as { on: Record<string, unknown> };
      expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
      expect(rootRead(`.github/workflows/${n}.yml`)).toContain('./.github/actions/vps');
    }
    const entry = read('scripts/deploy-entry.sh');
    for (const verb of [
      'install',
      'deploy',
      'status',
      'sites',
      'nginx-http',
      'certs',
      'nginx-ssl',
      'nginx-root',
      'use-root',
      'diag',
      'verify-first',
      'smtp-open',
      'smtp-close',
    ])
      expect(entry).toContain(verb);
    expect(entry).toContain('unknown action');
    expect(rootRead('.github/workflows/vps-smtp.yml')).toContain("inputs.confirm == 'YES'");
    const ops = read('scripts/ops.sh');
    expect(ops).toContain('not overwriting');
    expect(ops).toContain('deploy/.env already exists: left untouched');
    expect(ops).not.toMatch(/cat deploy\/\.env|echo "\$\(val (AUTH|DB_|REDIS|METRICS)/);
  });
});

describe('build revision (DM-001)', () => {
  const root = new URL('../../../', import.meta.url);
  const file = (f: string) => readFileSync(new URL(f, root), 'utf8');
  it('every image records the source commit and version as labels', () => {
    for (const f of [
      'deploy/docker/server.Dockerfile',
      'apps/dashboard/Dockerfile',
      'apps/docs/Dockerfile',
    ]) {
      const d = file(f);
      expect(d, f).toMatch(/ARG GIT_SHA=unknown/);
      expect(d, f).toMatch(/org\.opencontainers\.image\.revision=\$\{GIT_SHA\}/);
      expect(d, f).toMatch(/org\.opencontainers\.image\.version=\$\{VERSION\}/);
    }
  });
  it('images.yml passes the commit and checks the label; deploy.yml verifies the running commit', () => {
    const images = file('.github/workflows/images.yml');
    expect(images).toContain('--build-arg GIT_SHA=${{ github.sha }}');
    expect(images).toContain('RepoDigests');
    const deploy = file('.github/workflows/deploy.yml');
    expect(deploy).toContain('org.opencontainers.image.revision');
    expect(deploy).toContain('Verify the running containers match the expected commit');
  });
  it('status and deploy print the revision lines', () => {
    expect(file('deploy/scripts/ops.sh')).toContain('deploy/scripts/revision.sh');
    expect(file('deploy/scripts/remote-deploy.sh')).toContain('deploy/scripts/revision.sh');
    expect(file('deploy/scripts/revision.sh')).toContain('org.opencontainers.image.revision');
  });
});
