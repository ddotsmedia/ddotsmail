import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { systemDnsResolver } from '@ddotmail/engine';
import { HealthModule } from './health.module.js';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access/access.guard.js';
import { createHmac } from 'node:crypto';
import { AuditController } from './audit/audit.controller.js';
import { KeysController } from './keys/keys.controller.js';
import { WhoamiController } from './keys/whoami.controller.js';
import { KEY_PEPPER, WEBHOOK_OPTS, INBOUND_SECRETS, DOMAIN_OPTS } from './keys/tokens.js';
import { WebhooksController } from './webhooks/webhooks.controller.js';
import { InboundWebhooksController } from './webhooks/inbound.controller.js';
import { DomainsService } from './domains/domains.service.js';
import { DomainsController, ApiDomainsController } from './domains/domains.controller.js';
import { SmtpCredentialsController } from './keys/smtp-credentials.controller.js';
import { TemplatesService } from './templates/templates.service.js';
import { TemplatesController, ApiTemplatesController } from './templates/templates.controller.js';
import {
  OrgUsageController,
  OrgPlanController,
  ApiUsageController,
} from './usage/usage.controller.js';
import { LogsController } from './logs/logs.controller.js';
import { SuppressionsController } from './webhooks/suppressions.controller.js';
import { APP_FILTER } from '@nestjs/core';
import { ProblemFilter } from './access/problem.filter.js';
import { EmailsController } from './email/emails.controller.js';
import { RouteRegistry } from './access/route-registry.js';
import { OrgsController } from './orgs/orgs.controller.js';
import { ProjectsController } from './orgs/projects.controller.js';
import { VerificationsController } from './verification/verification.controller.js';
import { VERIFICATION_PEPPER } from './verification/tokens.js';
import { AuthModule, type AuthModuleOptions } from './auth/auth.module.js';
import { AdminOrgsController, AdminUsersController } from './admin/tenants.controller.js';
import {
  AdminAbuseController,
  AdminApiKeysController,
  AdminDeliverabilityController,
  AdminDomainsController,
  AdminEmailsController,
  AdminWebhooksController,
} from './admin/resources.controller.js';
import { AdminPlatformController, PublicPlatformController } from './admin/platform.controller.js';
import { MeAdminController } from './admin/me.controller.js';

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
        SmtpCredentialsController,
        WhoamiController,
        AuditController,
        EmailsController,
        WebhooksController,
        SuppressionsController,
        InboundWebhooksController,
        DomainsController,
        LogsController,
        OrgUsageController,
        OrgPlanController,
        ApiUsageController,
        TemplatesController,
        ApiTemplatesController,
        ApiDomainsController,
        VerificationsController,
        AdminPlatformController,
        AdminUsersController,
        AdminOrgsController,
        AdminDomainsController,
        AdminApiKeysController,
        AdminEmailsController,
        AdminDeliverabilityController,
        AdminAbuseController,
        AdminWebhooksController,
        PublicPlatformController,
        MeAdminController,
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
        {
          provide: WEBHOOK_OPTS,
          useValue: {
            authSecret: auth.secret,
            allowHttp: !auth.production,
            resolve: auth.webhookResolver,
          },
        },
        {
          provide: VERIFICATION_PEPPER,
          useValue: createHmac('sha256', auth.secret)
            .update('ddotmail/verification-pepper')
            .digest('hex'),
        },
        { provide: INBOUND_SECRETS, useValue: { resend: auth.resendWebhookSecret } },
        {
          provide: DOMAIN_OPTS,
          useValue: {
            authSecret: auth.secret,
            baseDomain: auth.baseDomain ?? 'localhost',
            resolver: auth.dnsResolver ?? systemDnsResolver,
          },
        },
        DomainsService,
        TemplatesService,
        RouteRegistry,
      ],
    };
  }
}
