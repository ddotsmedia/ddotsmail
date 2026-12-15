import { Module, type DynamicModule } from '@nestjs/common';
import { HealthModule } from './health.module.js';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access/access.guard.js';
import { RouteRegistry } from './access/route-registry.js';
import { OrgsController } from './orgs/orgs.controller.js';
import { ProjectsController } from './orgs/projects.controller.js';
import { AuthModule, type AuthModuleOptions } from './auth/auth.module.js';

@Module({})
export class AppModule {
  static register(auth: AuthModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule, AuthModule.register(auth)],
      controllers: [OrgsController, ProjectsController],
      providers: [{ provide: APP_GUARD, useClass: AccessGuard }, RouteRegistry],
    };
  }
}
