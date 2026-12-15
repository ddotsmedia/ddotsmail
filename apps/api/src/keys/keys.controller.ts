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
import { API_SCOPES } from '@ddotmail/shared';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { KEY_PEPPER } from './tokens.js';
import { generateKey } from './key-crypto.js';

const createKey = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(API_SCOPES)).min(1).max(API_SCOPES.length),
  expiresAt: z.coerce.date().min(new Date()).optional(),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id404 = (v: string) => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};

/** Public projection: never includes the hash. */
const cols = {
  id: schema.apiKeys.id,
  name: schema.apiKeys.name,
  prefix: schema.apiKeys.prefix,
  scopes: schema.apiKeys.scopes,
  environmentId: schema.apiKeys.environmentId,
  lastUsedAt: schema.apiKeys.lastUsedAt,
  expiresAt: schema.apiKeys.expiresAt,
  revokedAt: schema.apiKeys.revokedAt,
  createdAt: schema.apiKeys.createdAt,
};

@Controller('v1/orgs/:orgId/projects/:projectId/environments/:environmentId/keys')
export class KeysController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(KEY_PEPPER) private readonly pepper: string,
  ) {}

  private async env(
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
      await this.env(tx, u, projectId, environmentId);
      const rows = await tx
        .select(cols)
        .from(schema.apiKeys)
        .where(
          and(
            eq(schema.apiKeys.organizationId, u.orgId),
            eq(schema.apiKeys.environmentId, environmentId),
          ),
        );
      return { data: rows };
    });
  }

  /** The full key is returned exactly once, here. */
  @Post()
  @RequirePermission('apikey:create')
  create(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Body(new ZodPipe(createKey)) body: z.infer<typeof createKey>,
  ) {
    const key = generateKey(this.pepper);
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.env(tx, u, projectId, environmentId);
      const [row] = await tx
        .insert(schema.apiKeys)
        .values({
          organizationId: u.orgId,
          projectId,
          environmentId,
          name: body.name,
          prefix: key.prefix,
          keyHash: key.hash,
          scopes: body.scopes,
          expiresAt: body.expiresAt ?? null,
          createdBy: u.userId,
        })
        .returning(cols);
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'apikey.created',
        targetType: 'api_key',
        targetId: row!.id,
        metadata: { environmentId, prefix: key.prefix, scopes: body.scopes },
      });
      return { data: { ...row, token: key.token } };
    });
  }

  @Delete(':keyId')
  @HttpCode(200)
  @RequirePermission('apikey:revoke')
  revoke(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('keyId') keyId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.env(tx, u, projectId, environmentId);
      const [row] = await tx
        .update(schema.apiKeys)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.apiKeys.organizationId, u.orgId),
            eq(schema.apiKeys.environmentId, environmentId),
            eq(schema.apiKeys.id, id404(keyId)),
          ),
        )
        .returning(cols);
      if (!row) throw new NotFoundException();
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'apikey.revoked',
        targetType: 'api_key',
        targetId: row.id,
        metadata: { environmentId, prefix: row.prefix },
      });
      return { data: row };
    });
  }
}
