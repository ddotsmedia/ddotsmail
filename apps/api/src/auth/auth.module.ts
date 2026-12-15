import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Db } from '@ddotmail/db';
import { createAuth, type AuthMailer } from './auth.js';
import { AuthController } from './auth.controller.js';
import { AUTH, AUTH_MAILER, DB } from './tokens.js';

export type AuthModuleOptions = {
  db: Db;
  mailer: AuthMailer;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  production: boolean;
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
        { provide: AUTH_MAILER, useValue: o.mailer },
        { provide: AUTH, useFactory: () => createAuth(o) },
      ],
      exports: [DB, AUTH, AUTH_MAILER],
    };
  }
}
