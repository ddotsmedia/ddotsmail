import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { variablesSchema } from '@ddotmail/shared';
import {
  ApiKeyAccess,
  CurrentOrgUser,
  CurrentPrincipal,
  RequirePermission,
  type OrgUser,
  type Principal,
} from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { TemplatesService } from './templates.service.js';

const source = {
  subject: z.string().trim().min(1).max(998),
  html: z
    .string()
    .max(512 * 1024)
    .optional(),
  text: z
    .string()
    .max(512 * 1024)
    .optional(),
  variables: variablesSchema.optional(),
};
export const createTemplate = z.object({ name: z.string().trim().min(1).max(100), ...source });
export const versionBody = z.object(source);
export const renderBody = z.object({
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});
const ver = new ParseIntPipe({
  exceptionFactory: () => new NotFoundException(),
});

@Controller('v1/orgs/:orgId/projects/:projectId/templates')
export class TemplatesController {
  constructor(private readonly svc: TemplatesService) {}
  private actor = (u: OrgUser) => ({ type: 'user' as const, userId: u.userId });

  @Get()
  @RequirePermission('template:read')
  list(@CurrentOrgUser() u: OrgUser, @Param('projectId') p: string) {
    return this.svc.list(u.orgId, p, u.userId);
  }

  @Post()
  @RequirePermission('template:manage')
  create(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Body(new ZodPipe(createTemplate)) b: z.infer<typeof createTemplate>,
  ) {
    const { name, ...rest } = b;
    return this.svc.create(u.orgId, p, name, rest, this.actor(u));
  }

  @Get(':templateId')
  @RequirePermission('template:read')
  get(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
  ) {
    return this.svc.get(u.orgId, p, id, u.userId);
  }

  @Delete(':templateId')
  @HttpCode(200)
  @RequirePermission('template:manage')
  remove(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
  ) {
    return this.svc.remove(u.orgId, p, id, this.actor(u));
  }

  @Post(':templateId/versions')
  @RequirePermission('template:manage')
  addVersion(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
    @Body(new ZodPipe(versionBody)) b: z.infer<typeof versionBody>,
  ) {
    return this.svc.addVersion(u.orgId, p, id, b, this.actor(u));
  }

  @Get(':templateId/versions/:version')
  @RequirePermission('template:read')
  getVersion(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
    @Param('version', ver) n: number,
  ) {
    return this.svc.getVersion(u.orgId, p, id, n, u.userId);
  }

  @Post(':templateId/versions/:version/publish')
  @HttpCode(200)
  @RequirePermission('template:manage')
  publish(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
    @Param('version', ver) n: number,
  ) {
    return this.svc.publish(u.orgId, p, id, n, this.actor(u));
  }

  @Post(':templateId/versions/:version/render')
  @HttpCode(200)
  @RequirePermission('template:read')
  render(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') p: string,
    @Param('templateId') id: string,
    @Param('version', ver) n: number,
    @Body(new ZodPipe(renderBody)) b: z.infer<typeof renderBody>,
  ) {
    return this.svc.render(u.orgId, p, id, n, b.variables, u.userId);
  }
}

type KeyP = Extract<Principal, { type: 'api_key' }>;
const key = (p: Principal): KeyP => {
  if (p.type !== 'api_key') throw new UnauthorizedException();
  return p;
};

/** Machine API: the key's project is the scope. */
@Controller('v1/templates')
export class ApiTemplatesController {
  constructor(private readonly svc: TemplatesService) {}
  private actor = (k: KeyP) => ({ type: 'api_key' as const, keyId: k.keyId });

  @Get()
  @ApiKeyAccess('templates:read')
  list(@CurrentPrincipal() p: Principal) {
    const k = key(p);
    return this.svc.list(k.orgId, k.projectId);
  }

  @Post()
  @ApiKeyAccess('templates:write')
  create(
    @CurrentPrincipal() p: Principal,
    @Body(new ZodPipe(createTemplate)) b: z.infer<typeof createTemplate>,
  ) {
    const k = key(p);
    const { name, ...rest } = b;
    return this.svc.create(k.orgId, k.projectId, name, rest, this.actor(k));
  }

  @Get(':templateId')
  @ApiKeyAccess('templates:read')
  get(@CurrentPrincipal() p: Principal, @Param('templateId') id: string) {
    const k = key(p);
    return this.svc.get(k.orgId, k.projectId, id);
  }

  @Delete(':templateId')
  @HttpCode(200)
  @ApiKeyAccess('templates:write')
  remove(@CurrentPrincipal() p: Principal, @Param('templateId') id: string) {
    const k = key(p);
    return this.svc.remove(k.orgId, k.projectId, id, this.actor(k));
  }

  @Post(':templateId/versions')
  @ApiKeyAccess('templates:write')
  addVersion(
    @CurrentPrincipal() p: Principal,
    @Param('templateId') id: string,
    @Body(new ZodPipe(versionBody)) b: z.infer<typeof versionBody>,
  ) {
    const k = key(p);
    return this.svc.addVersion(k.orgId, k.projectId, id, b, this.actor(k));
  }

  @Post(':templateId/versions/:version/publish')
  @HttpCode(200)
  @ApiKeyAccess('templates:write')
  publish(
    @CurrentPrincipal() p: Principal,
    @Param('templateId') id: string,
    @Param('version', ver) n: number,
  ) {
    const k = key(p);
    return this.svc.publish(k.orgId, k.projectId, id, n, this.actor(k));
  }

  @Post(':templateId/versions/:version/render')
  @HttpCode(200)
  @ApiKeyAccess('templates:read')
  render(
    @CurrentPrincipal() p: Principal,
    @Param('templateId') id: string,
    @Param('version', ver) n: number,
    @Body(new ZodPipe(renderBody)) b: z.infer<typeof renderBody>,
  ) {
    const k = key(p);
    return this.svc.render(k.orgId, k.projectId, id, n, b.variables);
  }
}
