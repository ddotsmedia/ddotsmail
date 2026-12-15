import { Controller, Get, Inject, Query } from '@nestjs/common';
import { z } from 'zod';
import { desc, eq, schema, withTenant, type Db } from '@ddotmail/db';
import { DB } from '../auth/tokens.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';

const limitSchema = z.coerce.number().int().min(1).max(200).default(50);

@Controller('v1/orgs/:orgId/audit-logs')
export class AuditController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @RequirePermission('audit:read')
  async list(@CurrentOrgUser() u: OrgUser, @Query('limit') limit?: string) {
    const n = limitSchema.catch(50).parse(limit);
    const rows = await withTenant(this.db, { orgId: u.orgId, userId: u.userId }, (tx) =>
      tx
        .select()
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.organizationId, u.orgId))
        .orderBy(desc(schema.auditLogs.seq))
        .limit(n),
    );
    return { data: rows };
  }
}
