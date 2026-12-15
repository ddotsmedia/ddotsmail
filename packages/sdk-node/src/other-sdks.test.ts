import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url).pathname;
const has = (bin: string) => spawnSync(bin, ['--version']).status === 0;
const run = (cmd: string, args: string[], cwd = root) =>
  spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 60_000 });

describe('generated SDKs', () => {
  it('are up to date with docs/openapi.json', () => {
    const r = run('node', ['scripts/gen-sdks.mjs', '--check']);
    expect(r.stderr + r.stdout).toContain('up to date');
    expect(r.status).toBe(0);
  });
  it.skipIf(!has('python3'))('python smoke tests pass', () => {
    const r = run(
      'python3',
      ['-I', '-m', 'unittest', 'discover', '-s', 'tests'],
      `${root}sdks/python`,
    );
    expect(r.stderr).toContain('OK');
    expect(r.status).toBe(0);
  });
  it.skipIf(!has('php'))('php smoke tests pass', () => {
    const r = run('php', ['tests/smoke.php'], `${root}sdks/php`);
    expect(r.stdout).not.toContain('FAIL');
    expect(r.status).toBe(0);
  });
});
