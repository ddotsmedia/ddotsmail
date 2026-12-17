import { Controller, Get, Inject } from '@nestjs/common';
import type { Db } from '@ddotmail/db';
import { CurrentPrincipal, SessionOnly, type Principal } from '../access/access.js';
import { ADMIN_OPTS, DB } from '../auth/tokens.js';
import type { AdminOpts } from './admin-opts.js';
import { adminStatus } from './status.js';

/**
 * The signed-in user's own admin standing, so the dashboard can show an Admin link and say what is
 * missing (2FA). It reveals nothing about other users.
 */
@Controller('v1/me/admin')
export class MeAdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ADMIN_OPTS) private readonly opts: AdminOpts,
  ) {}

  @Get()
  @SessionOnly()
  async get(@CurrentPrincipal() p: Principal) {
    if (p.type !== 'user') return { data: { platformAdmin: false } };
    const st = await adminStatus(this.db, this.opts, p.userId);
    if (!st.isAdmin) return { data: { platformAdmin: false } };
    return {
      data: {
        platformAdmin: true,
        twoFactorEnabled: st.twoFactor,
        twoFactorRequired: this.opts.require2fa,
        ready: st.dbReady && (st.twoFactor || !this.opts.require2fa),
      },
    };
  }
}
