import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ApiKeyAccess,
  CurrentOrgUser,
  CurrentPrincipal,
  RequirePermission,
  type OrgUser,
  type Principal,
} from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { DomainsService } from './domains.service.js';

export const createDomain = z.object({ name: z.string().trim().min(1).max(253) });

@Controller('v1/orgs/:orgId/projects/:projectId/domains')
export class DomainsController {
  constructor(private readonly svc: DomainsService) {}

  @Get()
  @RequirePermission('domain:read')
  list(@CurrentOrgUser() u: OrgUser, @Param('projectId') projectId: string) {
    return this.svc.list(u.orgId, projectId, u.userId);
  }

  @Post()
  @RequirePermission('domain:manage')
  create(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(createDomain)) body: z.infer<typeof createDomain>,
  ) {
    return this.svc.create(u.orgId, projectId, body.name, { type: 'user', userId: u.userId });
  }

  @Get(':domainId')
  @RequirePermission('domain:read')
  get(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('domainId') domainId: string,
  ) {
    return this.svc.get(u.orgId, projectId, domainId, u.userId);
  }

  @Post(':domainId/verify')
  @HttpCode(200)
  @RequirePermission('domain:manage')
  verify(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('domainId') domainId: string,
  ) {
    return this.svc.verify(u.orgId, projectId, domainId, { type: 'user', userId: u.userId });
  }

  @Delete(':domainId')
  @HttpCode(200)
  @RequirePermission('domain:manage')
  remove(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('domainId') domainId: string,
  ) {
    return this.svc.remove(u.orgId, projectId, domainId, { type: 'user', userId: u.userId });
  }
}

type KeyPrincipal = Extract<Principal, { type: 'api_key' }>;
const key = (p: Principal): KeyPrincipal => {
  if (p.type !== 'api_key') throw new UnauthorizedException();
  return p;
};

/** Machine API: the key's project is the scope; nothing in the path can widen it. */
@Controller('v1/domains')
export class ApiDomainsController {
  constructor(private readonly svc: DomainsService) {}

  @Get()
  @ApiKeyAccess('domains:read')
  list(@CurrentPrincipal() p: Principal) {
    const k = key(p);
    return this.svc.list(k.orgId, k.projectId);
  }

  @Post()
  @ApiKeyAccess('domains:write')
  create(
    @CurrentPrincipal() p: Principal,
    @Body(new ZodPipe(createDomain)) body: z.infer<typeof createDomain>,
  ) {
    const k = key(p);
    return this.svc.create(k.orgId, k.projectId, body.name, { type: 'api_key', keyId: k.keyId });
  }

  @Get(':domainId')
  @ApiKeyAccess('domains:read')
  get(@CurrentPrincipal() p: Principal, @Param('domainId') domainId: string) {
    const k = key(p);
    return this.svc.get(k.orgId, k.projectId, domainId);
  }

  @Post(':domainId/verify')
  @HttpCode(200)
  @ApiKeyAccess('domains:write')
  verify(@CurrentPrincipal() p: Principal, @Param('domainId') domainId: string) {
    const k = key(p);
    return this.svc.verify(k.orgId, k.projectId, domainId, { type: 'api_key', keyId: k.keyId });
  }

  @Delete(':domainId')
  @HttpCode(200)
  @ApiKeyAccess('domains:write')
  remove(@CurrentPrincipal() p: Principal, @Param('domainId') domainId: string) {
    const k = key(p);
    return this.svc.remove(k.orgId, k.projectId, domainId, { type: 'api_key', keyId: k.keyId });
  }
}
