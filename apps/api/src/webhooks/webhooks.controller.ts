import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { and, eq, schema, withTenant, type Db } from '@ddotmail/db';
import {
  generateSigningSecret,
  sealSecret,
  UnsafeDestinationError,
  validateEndpointUrl,
} from '@ddotmail/engine';
import { EMAIL_EVENT_TYPES } from '@ddotmail/shared';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { WEBHOOK_OPTS, type WebhookOpts } from '../keys/tokens.js';

const EVENT_NAMES = ['*', ...EMAIL_EVENT_TYPES.map((t) => `email.${t}`)] as const;
const createEndpoint = z.object({
  url: z.string().trim().min(1).max(2048),
  events: z.array(z.enum(EVENT_NAMES)).min(1).max(EVENT_NAMES.length),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id404 = (v: string) => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};
const MAX_ENDPOINTS_PER_ENV = 20;

/** Public projection: the sealed secret is never returned. */
const cols = {
  id: schema.webhookEndpoints.id,
  url: schema.webhookEndpoints.url,
  events: schema.webhookEndpoints.events,
  status: schema.webhookEndpoints.status,
  disabledReason: schema.webhookEndpoints.disabledReason,
  consecutiveFailures: schema.webhookEndpoints.consecutiveFailures,
  environmentId: schema.webhookEndpoints.environmentId,
  createdAt: schema.webhookEndpoints.createdAt,
};

@Controller('v1/orgs/:orgId/projects/:projectId/environments/:environmentId/webhooks')
export class WebhooksController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(WEBHOOK_OPTS) private readonly opts: WebhookOpts,
  ) {}

  private async assertEnv(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    u: OrgUser,
    projectId: string,
    environmentId: string,
  ) {
    const [env] = await tx
      .select({ id: schema.environments.id })
      .from(schema.environments)
      .where(
        and(
          eq(schema.environments.organizationId, u.orgId),
          eq(schema.environments.projectId, id404(projectId)),
          eq(schema.environments.id, id404(environmentId)),
        ),
      );
    if (!env) throw new NotFoundException();
  }

  @Get()
  @RequirePermission('webhook:read')
  list(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const rows = await tx
        .select(cols)
        .from(schema.webhookEndpoints)
        .where(
          and(
            eq(schema.webhookEndpoints.organizationId, u.orgId),
            eq(schema.webhookEndpoints.environmentId, environmentId),
          ),
        );
      return { data: rows };
    });
  }

  /** The signing secret is returned exactly once, here. */
  @Post()
  @RequirePermission('webhook:manage')
  async create(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body(new ZodPipe(createEndpoint)) body: z.infer<typeof createEndpoint>,
  ) {
    try {
      await validateEndpointUrl(body.url, {
        allowHttp: this.opts.allowHttp,
        resolve: this.opts.resolve,
      });
    } catch (e) {
      if (e instanceof UnsafeDestinationError)
        throw new UnprocessableEntityException({ error: 'unsafe_url', message: e.message });
      throw e;
    }
    const secret = generateSigningSecret();
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const existing = await tx
        .select({ id: schema.webhookEndpoints.id })
        .from(schema.webhookEndpoints)
        .where(
          and(
            eq(schema.webhookEndpoints.organizationId, u.orgId),
            eq(schema.webhookEndpoints.environmentId, environmentId),
          ),
        );
      if (existing.length >= MAX_ENDPOINTS_PER_ENV)
        throw new UnprocessableEntityException({
          error: 'too_many_endpoints',
          message: `At most ${MAX_ENDPOINTS_PER_ENV} webhook endpoints per environment`,
        });
      const [row] = await tx
        .insert(schema.webhookEndpoints)
        .values({
          organizationId: u.orgId,
          projectId,
          environmentId,
          url: body.url,
          events: [...new Set(body.events)],
          secretEnc: sealSecret(secret, this.opts.authSecret),
        })
        .returning(cols);
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'webhook.created',
        targetType: 'webhook_endpoint',
        targetId: row!.id,
        metadata: { environmentId, url: body.url, events: body.events },
      });
      return { data: { ...row, signing_secret: secret } };
    });
  }

  @Delete(':endpointId')
  @HttpCode(200)
  @RequirePermission('webhook:manage')
  remove(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('endpointId') endpointId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const [row] = await tx
        .delete(schema.webhookEndpoints)
        .where(
          and(
            eq(schema.webhookEndpoints.organizationId, u.orgId),
            eq(schema.webhookEndpoints.environmentId, environmentId),
            eq(schema.webhookEndpoints.id, id404(endpointId)),
          ),
        )
        .returning(cols);
      if (!row) throw new NotFoundException();
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'webhook.deleted',
        targetType: 'webhook_endpoint',
        targetId: row.id,
        metadata: { environmentId, url: row.url },
      });
      return { data: row };
    });
  }
}
