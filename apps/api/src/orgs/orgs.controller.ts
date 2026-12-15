import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { and, eq, schema, uuidv7, withTenant, type Db } from '@ddotmail/db';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import {
  CurrentOrgUser,
  CurrentPrincipal,
  RequirePermission,
  SessionOnly,
  type OrgUser,
  type Principal,
} from '../access/access.js';
import { conflictOnDuplicate } from '../access/errors.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { NotFoundException } from '@nestjs/common';

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, 'lowercase letters, digits and dashes, max 40');
const createOrg = z.object({ name: z.string().trim().min(1).max(100), slug: slugSchema });

@Controller('v1/orgs')
export class OrgsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @SessionOnly()
  list(@CurrentPrincipal() p: Principal) {
    if (p.type !== 'user') throw new NotFoundException();
    return withTenant(this.db, { userId: p.userId }, async (tx) => {
      const rows = await tx
        .select({
          id: schema.organizations.id,
          name: schema.organizations.name,
          slug: schema.organizations.slug,
          role: schema.memberships.role,
        })
        .from(schema.organizations)
        .innerJoin(
          schema.memberships,
          and(
            eq(schema.memberships.organizationId, schema.organizations.id),
            eq(schema.memberships.userId, p.userId),
          ),
        );
      return { data: rows };
    });
  }

  @Post()
  @SessionOnly()
  async create(
    @CurrentPrincipal() p: Principal,
    @Body(new ZodPipe(createOrg)) body: z.infer<typeof createOrg>,
  ) {
    if (p.type !== 'user') throw new NotFoundException();
    const orgId = uuidv7();
    try {
      return await withTenant(this.db, { orgId, userId: p.userId }, async (tx) => {
        const [org] = await tx
          .insert(schema.organizations)
          .values({ id: orgId, ...body })
          .returning();
        await tx
          .insert(schema.memberships)
          .values({ organizationId: orgId, userId: p.userId, role: 'owner' });
        await writeAudit(tx, {
          orgId,
          actor: { type: 'user', userId: p.userId },
          action: 'organization.created',
          targetType: 'organization',
          targetId: orgId,
          metadata: { slug: body.slug },
        });
        return { data: { ...org, role: 'owner' } };
      });
    } catch (e) {
      conflictOnDuplicate(e, 'organization slug already taken');
    }
  }

  @Get(':orgId')
  @RequirePermission('org:read')
  async get(@CurrentOrgUser() u: OrgUser) {
    const [org] = await withTenant(this.db, { orgId: u.orgId, userId: u.userId }, (tx) =>
      tx.select().from(schema.organizations).where(eq(schema.organizations.id, u.orgId)),
    );
    if (!org) throw new NotFoundException();
    return { data: { ...org, role: u.role } };
  }

  @Get(':orgId/members')
  @RequirePermission('member:read')
  async members(@CurrentOrgUser() u: OrgUser, @Param('orgId') _orgId: string) {
    const rows = await withTenant(this.db, { orgId: u.orgId, userId: u.userId }, (tx) =>
      tx
        .select({
          userId: schema.memberships.userId,
          role: schema.memberships.role,
          email: schema.users.email,
          name: schema.users.name,
        })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        .where(eq(schema.memberships.organizationId, u.orgId)),
    );
    return { data: rows };
  }
}
