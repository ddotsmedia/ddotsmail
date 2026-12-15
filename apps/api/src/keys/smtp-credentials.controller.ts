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
} from '@nestjs/common';
import { z } from 'zod';
import { and, eq, schema, withTenant, type Db } from '@ddotmail/db';
import { generateSmtpCredential, smtpPepper } from '@ddotmail/engine';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { WEBHOOK_OPTS, type WebhookOpts } from './tokens.js';

const createCred = z.object({
  name: z.string().trim().min(1).max(100),
  expiresAt: z.coerce.date().min(new Date()).optional(),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id404 = (v: string) => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};

/** Public projection: never the hash. */
const cols = {
  id: schema.smtpCredentials.id,
  name: schema.smtpCredentials.name,
  username: schema.smtpCredentials.username,
  environmentId: schema.smtpCredentials.environmentId,
  lastUsedAt: schema.smtpCredentials.lastUsedAt,
  expiresAt: schema.smtpCredentials.expiresAt,
  revokedAt: schema.smtpCredentials.revokedAt,
  createdAt: schema.smtpCredentials.createdAt,
};

/** SMTP logins are as sensitive as API keys, so they use the apikey permissions. */
@Controller('v1/orgs/:orgId/projects/:projectId/environments/:environmentId/smtp-credentials')
export class SmtpCredentialsController {
  private readonly pepper: string;
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(WEBHOOK_OPTS) opts: WebhookOpts,
  ) {
    this.pepper = smtpPepper(opts.authSecret);
  }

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
  @RequirePermission('apikey:read')
  list(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      return {
        data: await tx
          .select(cols)
          .from(schema.smtpCredentials)
          .where(
            and(
              eq(schema.smtpCredentials.organizationId, u.orgId),
              eq(schema.smtpCredentials.environmentId, environmentId),
            ),
          ),
      };
    });
  }

  /** The password is returned exactly once, here. */
  @Post()
  @RequirePermission('apikey:create')
  create(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body(new ZodPipe(createCred)) body: z.infer<typeof createCred>,
  ) {
    const c = generateSmtpCredential(this.pepper);
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const [row] = await tx
        .insert(schema.smtpCredentials)
        .values({
          organizationId: u.orgId,
          projectId,
          environmentId,
          name: body.name,
          username: c.username,
          passwordHash: c.hash,
          expiresAt: body.expiresAt ?? null,
          createdBy: u.userId,
        })
        .returning(cols);
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'smtp_credential.created',
        targetType: 'smtp_credential',
        targetId: row!.id,
        metadata: { environmentId, username: c.username },
      });
      return { data: { ...row, password: c.password } };
    });
  }

  @Delete(':credentialId')
  @HttpCode(200)
  @RequirePermission('apikey:revoke')
  revoke(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('credentialId') credentialId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const [row] = await tx
        .update(schema.smtpCredentials)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.smtpCredentials.organizationId, u.orgId),
            eq(schema.smtpCredentials.environmentId, environmentId),
            eq(schema.smtpCredentials.id, id404(credentialId)),
          ),
        )
        .returning(cols);
      if (!row) throw new NotFoundException();
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'smtp_credential.revoked',
        targetType: 'smtp_credential',
        targetId: row.id,
        metadata: { environmentId, username: row.username },
      });
      return { data: row };
    });
  }
}
