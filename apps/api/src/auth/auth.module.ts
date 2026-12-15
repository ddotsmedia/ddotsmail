import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Db } from '@ddotmail/db';
import { createAuth, type AuthMailer } from './auth.js';
import { AuthController } from './auth.controller.js';
import { AUTH, AUTH_MAILER, DB, TRUSTED_ORIGINS } from './tokens.js';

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
        { provide: AUTH, useFactory: () => createAuth(o) },
      ],
      exports: [DB, AUTH, AUTH_MAILER, TRUSTED_ORIGINS],
    };
  }
}
