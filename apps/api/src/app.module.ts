import { Module, type DynamicModule } from '@nestjs/common';
import { HealthModule } from './health.module.js';
import { AuthModule, type AuthModuleOptions } from './auth/auth.module.js';

@Module({})
export class AppModule {
  static register(auth: AuthModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [HealthModule, AuthModule.register(auth)],
    };
  }
}
