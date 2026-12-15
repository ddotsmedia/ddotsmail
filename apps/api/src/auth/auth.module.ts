import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Db } from '@ddotmail/db';
import { createAuth, type AuthMailer } from './auth.js';
import type { AdminOpts } from '../admin/admin-opts.js';
import type { ConfiguredOAuth } from './oauth-providers.js';
import { AuthController } from './auth.controller.js';
import { ADMIN_OPTS, AUTH, AUTH_MAILER, DB, TRUSTED_ORIGINS } from './tokens.js';

export type AuthModuleOptions = {
  db: Db;
  mailer: AuthMailer;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  production: boolean;
  signupEnabled?: boolean;
  baseDomain?: string;
  /** Test seam: DNS resolver used to verify sending domains. */
  dnsResolver?: import('@ddotmail/engine').DnsResolver;
  /** Svix signing secret of the Resend webhook (`whsec_...`). Unset = inbound endpoint disabled. */
  resendWebhookSecret?: string;
  /** Test seam: DNS resolver used to validate webhook URLs. */
  webhookResolver?: import('@ddotmail/engine').Resolver;
  /** BYPASSRLS handle used only by platform-admin routes. Unset = admin panel disabled (503). */
  adminDb?: Db | null;
  /** Verified emails that are platform admins without a DB flag (bootstrap). */
  platformAdminEmails?: string[];
  /** Require TOTP 2FA for platform admins (default true). */
  adminRequire2fa?: boolean;
  /** Counts of the BullMQ send queue (admin queue page). */
  queueCounts?: () => Promise<Record<string, number>>;
  /** Which sending providers have credentials configured (names only). */
  providers?: { name: string; configured: boolean }[];
  /** Configured social login providers (see oauth-providers.ts). */
  oauth?: ConfiguredOAuth[];
};

@Global()
@Module({})
export class AuthModule {
  static register(o: AuthModuleOptions): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController],
      providers: [
        { provide: DB, useValue: o.db },
        { provide: TRUSTED_ORIGINS, useValue: [new URL(o.baseURL).origin, ...o.trustedOrigins] },
        { provide: AUTH_MAILER, useValue: o.mailer },
        { provide: AUTH, useFactory: () => createAuth({ ...o, adminDb: o.adminDb ?? null }) },
        {
          provide: ADMIN_OPTS,
          useValue: {
            db: o.adminDb ?? null,
            emails: (o.platformAdminEmails ?? [])
              .map((e) => e.trim().toLowerCase())
              .filter(Boolean),
            require2fa: o.adminRequire2fa !== false,
            signupEnv: o.signupEnabled !== false,
            queueCounts: o.queueCounts,
            providers: o.providers ?? [],
            dnsResolver: o.dnsResolver,
            socialProviders: (o.oauth ?? []).map(({ id, label }) => ({ id, label })),
          } satisfies AdminOpts,
        },
      ],
      exports: [DB, AUTH, AUTH_MAILER, TRUSTED_ORIGINS, ADMIN_OPTS],
    };
  }
}
