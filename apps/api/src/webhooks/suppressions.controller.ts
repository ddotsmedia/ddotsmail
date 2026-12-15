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
import { and, desc, eq, schema, withTenant, type Db } from '@ddotmail/db';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';

const addSuppression = z.object({
  address: z.string().trim().toLowerCase().email().max(320),
  stream: z.enum(['all', 'transactional', 'marketing']).default('all'),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cols = {
  id: schema.suppressions.id,
  address: schema.suppressions.address,
  reason: schema.suppressions.reason,
  stream: schema.suppressions.stream,
  createdAt: schema.suppressions.createdAt,
};

@Controller('v1/orgs/:orgId/suppressions')
export class SuppressionsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @RequirePermission('suppression:read')
  list(@CurrentOrgUser() u: OrgUser) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => ({
      data: await tx
        .select(cols)
        .from(schema.suppressions)
        .where(eq(schema.suppressions.organizationId, u.orgId))
        .orderBy(desc(schema.suppressions.createdAt))
        .limit(500),
    }));
  }

  @Post()
  @RequirePermission('suppression:manage')
  add(
    @CurrentOrgUser() u: OrgUser,
    @Body(new ZodPipe(addSuppression)) body: z.infer<typeof addSuppression>,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await tx
        .insert(schema.suppressions)
        .values({
          organizationId: u.orgId,
          address: body.address,
          stream: body.stream,
          reason: 'manual',
          createdBy: u.userId,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select(cols)
        .from(schema.suppressions)
        .where(
          and(
            eq(schema.suppressions.organizationId, u.orgId),
            eq(schema.suppressions.address, body.address),
            eq(schema.suppressions.stream, body.stream),
          ),
        );
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'suppression.added',
        targetType: 'suppression',
        targetId: row!.id,
        metadata: { address: body.address, stream: body.stream },
      });
      return { data: row };
    });
  }

  /** Removing a suppression can resume mail to a bounced or complaining address, so it is audited. */
  @Delete(':suppressionId')
  @HttpCode(200)
  @RequirePermission('suppression:manage')
  remove(@CurrentOrgUser() u: OrgUser, @Param('suppressionId') id: string) {
    if (!UUID.test(id)) throw new NotFoundException();
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      const [row] = await tx
        .delete(schema.suppressions)
        .where(and(eq(schema.suppressions.organizationId, u.orgId), eq(schema.suppressions.id, id)))
        .returning(cols);
      if (!row) throw new NotFoundException();
      await writeAudit(tx, {
        orgId: u.orgId,
        actor: { type: 'user', userId: u.userId },
        action: 'suppression.removed',
        targetType: 'suppression',
        targetId: row.id,
        metadata: { address: row.address, stream: row.stream, reason: row.reason },
      });
      return { data: row };
    });
  }
}
