import { z } from 'zod';
import { PORTS } from './ports.js';

const port = (def: number) => z.coerce.number().int().min(1).max(65535).default(def);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  BASE_DOMAIN: z
    .string()
    .min(1)
    .regex(/^[a-z0-9.-]+$/i, 'BASE_DOMAIN must be a hostname')
    .default('localhost'),
  API_PORT: port(PORTS.api),
  DASHBOARD_PORT: port(PORTS.dashboard),
  GATEWAY_PORT: port(PORTS.gateway),
  WORKER_PORT: port(PORTS.worker),
  /** STARTTLS submission (587 in production behind the port map). */
  SMTP_SUBMISSION_PORT: port(PORTS.smtpSubmission),
  /** Implicit TLS submission (465 in production). */
  SMTP_TLS_PORT: port(PORTS.smtpTls),
  SMTP_TLS_KEY_FILE: z.string().min(1).optional(),
  SMTP_TLS_CERT_FILE: z.string().min(1).optional(),
  DATABASE_URL: z
    .string()
    .url()
    .default(`postgres://ddotmail:ddotmail@127.0.0.1:${PORTS.postgres}/ddotmail`),
  /** Platform-admin role (BYPASSRLS) used only by the worker's cross-tenant loops. */
  DATABASE_ADMIN_URL: z
    .string()
    .url()
    .default(`postgres://ddotmail_admin:ddotmail_admin@127.0.0.1:${PORTS.postgres}/ddotmail`),
  RESEND_API_KEY: z.string().min(1).optional(),
  SENDGRID_API_KEY: z.string().min(1).optional(),
  SES_REGION: z.string().min(1).optional(),
  SES_ACCESS_KEY_ID: z.string().min(1).optional(),
  SES_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  SES_SESSION_TOKEN: z.string().min(1).optional(),
  SES_CONFIGURATION_SET: z.string().min(1).optional(),
  /** Generic SMTP relay used as a sending provider (not the submission gateway). */
  SMTP_RELAY_HOST: z.string().min(1).optional(),
  SMTP_RELAY_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_RELAY_USER: z.string().min(1).optional(),
  SMTP_RELAY_PASS: z.string().min(1).optional(),
  SMTP_RELAY_SECURE: z.enum(['true', 'false']).default('false'),
  /**
   * Comma-separated priority order of configured providers: direct, resend, ses, sendgrid, smtp.
   * `direct` is DdotsMail's own delivery (MX lookup + SMTP); the others are optional fallbacks.
   */
  PROVIDER_ORDER: z.string().default('direct,resend,ses,sendgrid,smtp'),
  /** Own delivery straight to recipients' mail servers (no third-party provider). Default: on in production, off in dev/test. */
  DIRECT_DELIVERY: z.enum(['true', 'false']).optional(),
  /** EHLO name; must equal the server IP's PTR record. Default mail.BASE_DOMAIN. */
  MAIL_HOSTNAME: z
    .string()
    .regex(/^[a-z0-9.-]+$/i)
    .optional(),
  /** Domain of every Return-Path; its MX must point at MAIL_HOSTNAME. Default bounces.BASE_DOMAIN. */
  BOUNCE_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+$/i)
    .optional(),
  /** Port of the worker's receive-only bounce listener; 0 turns it off. */
  BOUNCE_SMTP_PORT: z.coerce.number().int().min(0).max(65535).default(PORTS.bounceMx),
  /** Only deliver over STARTTLS (default: opportunistic TLS, like other public MTAs). */
  DIRECT_REQUIRE_TLS: z.enum(['true', 'false']).default('false'),
  /** Messages per destination domain per minute (big mailbox providers get tighter caps). */
  DIRECT_PER_DOMAIN_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  /** Directory with `<BASE_DOMAIN>.pem`: DKIM key of the platform's own domain (account emails). */
  DKIM_KEY_DIR: z.string().min(1).optional(),
  PLATFORM_DKIM_SELECTOR: z
    .string()
    .regex(/^[a-z0-9-]+$/i)
    .default('ddotmail'),
  /** Svix signing secret of the Resend webhook; the inbound endpoint is disabled when unset. */
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** From address of account emails (verification, password reset). Default: DdotsMail <no-reply@BASE_DOMAIN>. */
  AUTH_EMAIL_FROM: z.string().min(3).optional(),
  /** Comma-separated verified emails that are platform admins (bootstrap; no DB flag needed). */
  PLATFORM_ADMIN_EMAILS: z.string().optional(),
  /** Platform admins must have TOTP 2FA (default true). Only set false on a local dev machine. */
  ADMIN_REQUIRE_2FA: z.enum(['true', 'false']).default('false'),
  /** Social login. A provider's button appears only when both its client id and secret are set. */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  MICROSOFT_CLIENT_ID: z.string().min(1).optional(),
  MICROSOFT_CLIENT_SECRET: z.string().min(1).optional(),
  /** Entra tenant for Microsoft sign-in: common (any account), organizations, consumers or a tenant id. */
  MICROSOFT_TENANT_ID: z.string().min(1).default('common'),
  /** Bearer token for GET /metrics on the API; the endpoint is disabled (404) when unset. */
  METRICS_TOKEN: z.string().min(16).optional(),
  REDIS_URL: z.string().url().default(`redis://127.0.0.1:${PORTS.redis}`),
  SMTP_DEV_HOST: z.string().default('127.0.0.1'),
  SMTP_DEV_PORT: port(PORTS.mailpitSmtp),
  API_PUBLIC_URL: z.string().url().default(`http://localhost:${PORTS.api}`),
  DASHBOARD_PUBLIC_URL: z.string().url().default(`http://localhost:${PORTS.dashboard}`),
  /** Extra exact origins (comma-separated, https://host only) the dashboard may be served from, e.g. an alias hostname. */
  EXTRA_TRUSTED_ORIGINS: z.string().optional(),
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters').optional(),
  SIGNUP_ENABLED: z.enum(['true', 'false']).optional(),
  TRACKING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof envSchema>;

/** Open sign-up is on in dev/test and off in production unless explicitly enabled. */
export function signupEnabled(env: Pick<Env, 'NODE_ENV' | 'SIGNUP_ENABLED'>): boolean {
  return env.SIGNUP_ENABLED ? env.SIGNUP_ENABLED === 'true' : env.NODE_ENV !== 'production';
}

/** A blank value (`KEY=` in an env file, as compose passes it) means "not set", the same as leaving the key out. */
function withoutBlanks(
  source: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
}

/** Lower-cased bootstrap admin emails from PLATFORM_ADMIN_EMAILS. */
export function platformAdminEmails(env: Pick<Env, 'PLATFORM_ADMIN_EMAILS'>): string[] {
  return (env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@'));
}

/** Which sending providers have credentials (names only, never values). */
export function configuredProviders(env: Env): { name: string; configured: boolean }[] {
  return [
    { name: 'direct', configured: directDeliveryEnabled(env) },
    { name: 'resend', configured: Boolean(env.RESEND_API_KEY) },
    { name: 'ses', configured: Boolean(env.SES_REGION && env.SES_ACCESS_KEY_ID) },
    { name: 'sendgrid', configured: Boolean(env.SENDGRID_API_KEY) },
    { name: 'smtp', configured: Boolean(env.SMTP_RELAY_HOST) },
  ];
}

export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(withoutBlanks(source));
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production' && env.BASE_DOMAIN === 'localhost') {
    throw new Error('Invalid environment: BASE_DOMAIN must be set in production');
  }
  if (env.NODE_ENV === 'production' && !env.AUTH_SECRET) {
    throw new Error('Invalid environment: AUTH_SECRET is required in production');
  }
  return env;
}

/** Direct delivery is the production default; dev and test use the simulator unless asked. */
export function directDeliveryEnabled(env: Pick<Env, 'NODE_ENV' | 'DIRECT_DELIVERY'>): boolean {
  return env.DIRECT_DELIVERY ? env.DIRECT_DELIVERY === 'true' : env.NODE_ENV === 'production';
}

/** Direct delivery names derived from BASE_DOMAIN unless set. */
export function mailNames(env: Pick<Env, 'BASE_DOMAIN' | 'MAIL_HOSTNAME' | 'BOUNCE_DOMAIN'>) {
  return {
    ehloName: env.MAIL_HOSTNAME ?? `mail.${env.BASE_DOMAIN}`,
    bounceDomain: env.BOUNCE_DOMAIN ?? `bounces.${env.BASE_DOMAIN}`,
  };
}

/** Dev/test-only fallback so local runs work without a .env file. Never used in production. */
export const DEV_AUTH_SECRET = 'dev-only-secret-change-me-0123456789abcdef';

/** Origins allowed for cookie-authenticated writes: the dashboard URL plus exact extras. No wildcards, no paths; https only in production. */
export function trustedDashboardOrigins(
  env: Pick<Env, 'NODE_ENV' | 'DASHBOARD_PUBLIC_URL' | 'EXTRA_TRUSTED_ORIGINS'>,
): string[] {
  const raw = [env.DASHBOARD_PUBLIC_URL, ...(env.EXTRA_TRUSTED_ORIGINS ?? '').split(',')]
    .map((v) => v.trim())
    .filter((v) => v !== '');
  const out = new Set<string>();
  for (const v of raw) {
    let u: URL;
    try {
      u = new URL(v);
    } catch {
      throw new Error(`Invalid environment: trusted origin "${v}" is not a URL`);
    }
    const production = env.NODE_ENV === 'production';
    if (
      v.includes('*') ||
      (u.pathname !== '/' && u.pathname !== '') ||
      u.search ||
      u.hash ||
      u.username
    ) {
      throw new Error(`Invalid environment: trusted origin "${v}" must be a bare origin`);
    }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !production)) {
      throw new Error(`Invalid environment: trusted origin "${v}" must use https`);
    }
    out.add(u.origin);
  }
  return [...out];
}
