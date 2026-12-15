import { describe, expect, it } from 'vitest';
import { PORTS, PORT_RANGE, parseEnv, signupEnabled, trustedDashboardOrigins } from './index.js';

describe('parseEnv', () => {
  it('applies dev defaults', () => {
    const env = parseEnv({});
    expect(env.BASE_DOMAIN).toBe('localhost');
    expect(env.API_PORT).toBe(4500);
    expect(env.TRACKING_ENABLED).toBe(false);
  });
  it('coerces ports and accepts BASE_DOMAIN', () => {
    const env = parseEnv({ BASE_DOMAIN: 'ddotsmail.com', API_PORT: '4509' });
    expect(env.BASE_DOMAIN).toBe('ddotsmail.com');
    expect(env.API_PORT).toBe(4509);
  });
  it('rejects bad values with a readable message', () => {
    expect(() => parseEnv({ API_PORT: 'abc' })).toThrow(/API_PORT/);
    expect(() => parseEnv({ BASE_DOMAIN: 'bad domain!' })).toThrow(/BASE_DOMAIN/);
  });
  it('requires BASE_DOMAIN in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(/BASE_DOMAIN/);
  });
});

describe('AUTH_SECRET', () => {
  it('is required in production and length-checked', () => {
    expect(() => parseEnv({ NODE_ENV: 'production', BASE_DOMAIN: 'ddotsmail.com' })).toThrow(
      /AUTH_SECRET/,
    );
    expect(() => parseEnv({ AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
    expect(parseEnv({ AUTH_SECRET: 'x'.repeat(32) }).AUTH_SECRET).toHaveLength(32);
  });
});

describe('signupEnabled', () => {
  it('defaults on in dev and off in production, and can be overridden', () => {
    expect(signupEnabled(parseEnv({}))).toBe(true);
    const prod = {
      NODE_ENV: 'production',
      BASE_DOMAIN: 'ddotsmail.com',
      AUTH_SECRET: 'x'.repeat(32),
    };
    expect(signupEnabled(parseEnv(prod))).toBe(false);
    expect(signupEnabled(parseEnv({ ...prod, SIGNUP_ENABLED: 'true' }))).toBe(true);
  });
});

describe('PORTS', () => {
  it('are unique and inside the reserved range', () => {
    const values = Object.values(PORTS);
    expect(new Set(values).size).toBe(values.length);
    for (const p of values) {
      expect(p).toBeGreaterThanOrEqual(PORT_RANGE.min);
      expect(p).toBeLessThanOrEqual(PORT_RANGE.max);
    }
  });

  it('treats blank values like unset keys (compose passes KEY= for empty entries)', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      BASE_DOMAIN: 'example.com',
      AUTH_SECRET: 'x'.repeat(32),
      RESEND_API_KEY: '',
      SENDGRID_API_KEY: '  ',
      SES_REGION: '',
      SMTP_RELAY_HOST: '',
    });
    expect(env.RESEND_API_KEY).toBeUndefined();
    expect(env.SENDGRID_API_KEY).toBeUndefined();
    expect(env.SES_REGION).toBeUndefined();
  });
});

describe('trustedDashboardOrigins', () => {
  const prod = { NODE_ENV: 'production' as const, DASHBOARD_PUBLIC_URL: 'https://ddotsmail.com' };
  it('allows the dashboard URL plus exact extra origins, deduplicated', () => {
    expect(
      trustedDashboardOrigins({
        ...prod,
        EXTRA_TRUSTED_ORIGINS: 'https://app.ddotsmail.com, https://ddotsmail.com',
      }),
    ).toEqual(['https://ddotsmail.com', 'https://app.ddotsmail.com']);
  });
  it('rejects wildcards, paths, credentials and plain http in production', () => {
    for (const bad of [
      'https://*.ddotsmail.com',
      'https://a.com/x',
      'https://u:p@a.com',
      'http://a.com',
      'nope',
    ]) {
      expect(() => trustedDashboardOrigins({ ...prod, EXTRA_TRUSTED_ORIGINS: bad })).toThrow();
    }
  });
});
