import { Controller, Get } from '@nestjs/common';
import { ApiKeyAccess, CurrentPrincipal, type Principal } from '../access/access.js';

@Controller('v1')
export class WhoamiController {
  /** Lets an SDK confirm which organization/project/environment a key is bound to. */
  @Get('whoami')
  @ApiKeyAccess()
  whoami(@CurrentPrincipal() p: Principal) {
    if (p.type !== 'api_key') throw new Error('unreachable');
    return {
      data: {
        organizationId: p.orgId,
        projectId: p.projectId,
        environmentId: p.environmentId,
        scopes: p.scopes,
      },
    };
  }
}
