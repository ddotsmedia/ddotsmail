import { Body, Controller, Get, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { and, eq, isNull, schema, withTenant, type Db } from '@ddotmail/db';
import { DB } from '../auth/tokens.js';
import { writeAudit } from '../audit/audit.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';
import { conflictOnDuplicate } from '../access/errors.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { slugSchema } from './orgs.controller.js';

const createProject = z.object({ name: z.string().trim().min(1).max(100), slug: slugSchema });
const createEnv = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9-]+$/),
  sandbox: z.boolean().default(false),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOr404 = (v: string) => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};

@Controller('v1/orgs/:orgId/projects')
export class ProjectsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private ctx(u: OrgUser) {
    return { orgId: u.orgId, userId: u.userId };
  }

  @Get()
  @RequirePermission('project:read')
  async list(@CurrentOrgUser() u: OrgUser) {
    const rows = await withTenant(this.db, this.ctx(u), (tx) =>
      tx
        .select()
        .from(schema.projects)
        .where(and(eq(schema.projects.organizationId, u.orgId), isNull(schema.projects.deletedAt))),
    );
    return { data: rows };
  }

  @Post()
  @RequirePermission('project:create')
  async create(
    @CurrentOrgUser() u: OrgUser,
    @Body(new ZodPipe(createProject)) body: z.infer<typeof createProject>,
  ) {
    try {
      return await withTenant(this.db, this.ctx(u), async (tx) => {
        const [project] = await tx
          .insert(schema.projects)
          .values({ organizationId: u.orgId, ...body })
          .returning();
        await tx.insert(schema.environments).values([
          { organizationId: u.orgId, projectId: project!.id, name: 'production', sandbox: false },
          { organizationId: u.orgId, projectId: project!.id, name: 'development', sandbox: true },
        ]);
        await writeAudit(tx, {
          orgId: u.orgId,
          actor: { type: 'user', userId: u.userId },
          action: 'project.created',
          targetType: 'project',
          targetId: project!.id,
          metadata: { slug: body.slug },
        });
        return { data: project };
      });
    } catch (e) {
      conflictOnDuplicate(e, 'project slug already taken in this organization');
    }
  }

  @Get(':projectId')
  @RequirePermission('project:read')
  async get(@CurrentOrgUser() u: OrgUser, @Param('projectId') projectId: string) {
    const [p] = await withTenant(this.db, this.ctx(u), (tx) =>
      tx
        .select()
        .from(schema.projects)
        .where(
          and(
            eq(schema.projects.organizationId, u.orgId),
            eq(schema.projects.id, uuidOr404(projectId)),
            isNull(schema.projects.deletedAt),
          ),
        ),
    );
    if (!p) throw new NotFoundException();
    return { data: p };
  }

  @Get(':projectId/environments')
  @RequirePermission('environment:read')
  async environments(@CurrentOrgUser() u: OrgUser, @Param('projectId') projectId: string) {
    const pid = uuidOr404(projectId);
    return withTenant(this.db, this.ctx(u), async (tx) => {
      const [p] = await tx
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(and(eq(schema.projects.organizationId, u.orgId), eq(schema.projects.id, pid)));
      if (!p) throw new NotFoundException();
      const rows = await tx
        .select()
        .from(schema.environments)
        .where(
          and(
            eq(schema.environments.organizationId, u.orgId),
            eq(schema.environments.projectId, pid),
          ),
        );
      return { data: rows };
    });
  }

  @Post(':projectId/environments')
  @RequirePermission('environment:create')
  async createEnvironment(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(createEnv)) body: z.infer<typeof createEnv>,
  ) {
    const pid = uuidOr404(projectId);
    try {
      return await withTenant(this.db, this.ctx(u), async (tx) => {
        const [p] = await tx
          .select({ id: schema.projects.id })
          .from(schema.projects)
          .where(and(eq(schema.projects.organizationId, u.orgId), eq(schema.projects.id, pid)));
        if (!p) throw new NotFoundException();
        const [env] = await tx
          .insert(schema.environments)
          .values({ organizationId: u.orgId, projectId: pid, ...body })
          .returning();
        await writeAudit(tx, {
          orgId: u.orgId,
          actor: { type: 'user', userId: u.userId },
          action: 'environment.created',
          targetType: 'environment',
          targetId: env!.id,
          metadata: { projectId: pid, name: body.name, sandbox: body.sandbox },
        });
        return { data: env };
      });
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      conflictOnDuplicate(e, 'environment name already exists in this project');
    }
  }
}
