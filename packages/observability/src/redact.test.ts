import { describe, expect, it } from 'vitest';
import { logLine, redact, redactString } from './index.js';

describe('redaction', () => {
  it('masks recipient addresses and credentials inside free text', () => {
    const s = redactString(
      'sent to Alice.Smith@Example.com with Bearer abcdef1234567890 and ddm_0123456789ab_SECRETSECRET and whsec_abcdef123456',
    );
    expect(s).not.toMatch(/Smith|abcdef1234567890|SECRETSECRET|abcdef123456/);
    expect(s).toContain('A***@Example.com');
  });
  it('drops secret-looking keys at any depth and bounds depth and size', () => {
    const out = redact({
      user: 'bob@example.com',
      password: 'hunter2',
      nested: {
        apiKey: 'k',
        Authorization: 'Bearer zzzzzzzzzz',
        ok: 1,
        deep: { a: { b: { c: { d: { e: { f: 1 } } } } } },
      },
      list: Array.from({ length: 80 }, (_, i) => i),
      smtp: { passwordHash: 'x', username: 'smtp_x' },
    }) as {
      password: string;
      nested: { apiKey: string; ok: number; deep: unknown };
      list: unknown[];
      smtp: { passwordHash: string };
    };
    expect(JSON.stringify(out)).not.toMatch(/hunter2|zzzzzzzzzz|bob@/);
    expect(out.password).toBe('[redacted]');
    expect(out.nested.apiKey).toBe('[redacted]');
    expect(out.nested.ok).toBe(1);
    expect(out.list).toHaveLength(50);
    expect(JSON.stringify(out.nested.deep)).toContain('[truncated]');
    expect(out.smtp.passwordHash).toBe('[redacted]');
  });
  it('logLine is one JSON line with no leaked secrets', () => {
    const l = logLine('smtp.auth.failed', { ip: '1.2.3.4', password: 'p', to: 'x@y.com' });
    expect(l.includes('\n')).toBe(false);
    expect(l).not.toContain('"p"');
    expect(l).toContain('x***@y.com');
  });
});
