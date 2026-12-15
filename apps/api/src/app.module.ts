import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { HealthModule } from './health.module.js';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access/access.guard.js';
import { createHmac } from 'node:crypto';
import { AuditController } from './audit/audit.controller.js';
import { KeysController } from './keys/keys.controller.js';
import { WhoamiController } from './keys/whoami.controller.js';
import { KEY_PEPPER } from './keys/tokens.js';
import { APP_FILTER } from '@nestjs/core';
import { ProblemFilter } from './access/problem.filter.js';
import { EmailsController } from './email/emails.controller.js';
import { RouteRegistry } from './access/route-registry.js';
import { OrgsController } from './orgs/orgs.controller.js';
import { ProjectsController } from './orgs/projects.controller.js';
import { AuthModule, type AuthModuleOptions } from './auth/auth.module.js';

@Module({})
export class AppModule {
  static register(auth: AuthModuleOptions, extraControllers: Type[] = []): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule, AuthModule.register(auth)],
      controllers: [
        OrgsController,
        ProjectsController,
        KeysController,
        WhoamiController,
        AuditController,
        EmailsController,
        ...extraControllers,
      ],
      providers: [
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_FILTER, useClass: ProblemFilter },
        {
          provide: KEY_PEPPER,
          useValue: createHmac('sha256', auth.secret)
            .update('ddotmail/apikey-pepper')
            .digest('hex'),
        },
        RouteRegistry,
      ],
    };
  }
}
