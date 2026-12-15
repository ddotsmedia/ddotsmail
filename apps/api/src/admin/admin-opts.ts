import type { Db } from '@ddotmail/db';
import type { DnsResolver } from '@ddotmail/engine';

export type AdminOpts = {
  /** BYPASSRLS connection (ddotmail_admin). Null = admin panel disabled. */
  db: Db | null;
  /** Lower-cased bootstrap admin emails (must be verified). */
  emails: string[];
  require2fa: boolean;
  /** SIGNUP_ENABLED env: false is a hard off that the runtime switch cannot override. */
  signupEnv: boolean;
  queueCounts?: () => Promise<Record<string, number>>;
  providers: { name: string; configured: boolean }[];
  dnsResolver?: DnsResolver;
  /** Social login buttons to show (ids and labels only, never credentials). */
  socialProviders?: { id: string; label: string }[];
};
