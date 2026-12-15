import {
  CanActivate,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can } from '@ddotmail/shared';
import { eq, and, withTenant, schema, type Db } from '@ddotmail/db';
import { AUTH, DB } from '../auth/tokens.js';
import type { Auth } from '../auth/auth.js';
import { ACCESS_KEY, type AccessRule, type AuthedRequest } from './access.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deny by default: a route with no access annotation is rejected, so forgetting one fails closed.
 * Non-members get 404 (not 403) so organization ids cannot be probed.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!rule) throw new ForbiddenException('route has no access rule');
    if (rule.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    const session = await this.auth.api.getSession({ headers });
    if (!session) throw new UnauthorizedException();
    const userId = session.user.id;

    if (rule.kind === 'session') {
      req.principal = { type: 'user', userId };
      return true;
    }

    const orgId = (req.params as Record<string, string> | undefined)?.orgId;
    if (!orgId || !UUID_RE.test(orgId)) throw new NotFoundException();
    const [m] = await withTenant(this.db, { orgId, userId }, (tx) =>
      tx
        .select({ role: schema.memberships.role })
        .from(schema.memberships)
        .where(
          and(eq(schema.memberships.organizationId, orgId), eq(schema.memberships.userId, userId)),
        ),
    );
    if (!m) throw new NotFoundException();
    if (!can(m.role, rule.permission)) throw new ForbiddenException();
    req.principal = { type: 'user', userId, orgId, role: m.role as never };
    return true;
  }
}
