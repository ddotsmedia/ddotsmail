import { Controller, Get } from '@nestjs/common';
import { Public } from './access/access.js';

@Public()
@Controller()
export class HealthController {
  /** Liveness: the process is up. */
  @Get('healthz')
  healthz() {
    return { status: 'ok', service: 'api' };
  }

  /** Readiness: dependencies reachable. DB/Redis checks are added in M2; none required yet. */
  @Get('readyz')
  readyz() {
    return { status: 'ready', service: 'api', checks: {} };
  }
}
