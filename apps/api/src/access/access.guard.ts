import {
  CanActivate,
  ServiceUnavailableException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can } from '@ddotmail/shared';
import { eq, and, sql, withTenant, schema, type Db } from '@ddotmail/db';
import { ADMIN_OPTS, AUTH, DB, TRUSTED_ORIGINS } from '../auth/tokens.js';
import type { AdminOpts } from '../admin/admin-opts.js';
import type { Auth } from '../auth/auth.js';
import { KEY_PEPPER } from '../keys/tokens.js';
import { parseKey, verifySecret } from '../keys/key-crypto.js';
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
    @Inject(KEY_PEPPER) private readonly pepper: string,
    @Inject(TRUSTED_ORIGINS) private readonly trustedOrigins: string[] = [],
    @Inject(ADMIN_OPTS)
    private readonly admin: AdminOpts = {
      db: null,
      emails: [],
      require2fa: true,
      signupEnv: true,
      providers: [],
    },
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!rule) throw new ForbiddenException('route has no access rule');
    if (rule.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (rule.kind === 'apikey') return this.authenticateKey(req, rule.scope);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    // Cookie-authenticated writes must come from our own origin (CSRF defence in depth; SameSite=Lax is the first layer).
    const origin = req.headers.origin;
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      origin &&
      !this.trustedOrigins.includes(origin)
    ) {
      throw new ForbiddenException('invalid origin');
    }
    const session = await this.auth.api.getSession({ headers });
    if (!session) throw new UnauthorizedException();
    const userId = session.user.id;

    if (rule.kind === 'session') {
      req.principal = { type: 'user', userId };
      return true;
    }

    if (rule.kind === 'platform_admin') {
      await this.assertPlatformAdmin(userId);
      req.principal = { type: 'user', userId, platformAdmin: true };
      return true;
    }

    const orgId = (req.params as Record<string, string> | undefined)?.orgId;
    if (!orgId || !UUID_RE.test(orgId)) throw new NotFoundException();
    const [m] = await withTenant(this.db, { orgId, userId }, (tx) =>
      tx
        .select({ role: schema.memberships.role, deletedAt: schema.organizations.deletedAt })
        .from(schema.memberships)
        .innerJoin(
          schema.organizations,
          eq(schema.organizations.id, schema.memberships.organizationId),
        )
        .where(
          and(eq(schema.memberships.organizationId, orgId), eq(schema.memberships.userId, userId)),
        ),
    );
    // Organizations deleted by a platform admin disappear for their members.
    if (!m || m.deletedAt) throw new NotFoundException();
    if (!can(m.role, rule.permission)) throw new ForbiddenException();
    req.principal = { type: 'user', userId, orgId, role: m.role as never };
    return true;
  }

  /**
   * Non-admins get 404 so the admin surface cannot be discovered. An admin without TOTP 2FA gets a
   * 403 with code admin_2fa_required so the dashboard can send them to enrol.
   */
  private async assertPlatformAdmin(userId: string): Promise<void> {
    const [u] = await this.db
      .select({
        email: schema.users.email,
        verified: schema.users.emailVerified,
        flag: schema.users.isPlatformAdmin,
        twoFactor: schema.users.twoFactorEnabled,
        disabledAt: schema.users.disabledAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const isAdmin =
      !!u &&
      !u.disabledAt &&
      (u.flag || (u.verified && this.admin.emails.includes(u.email.toLowerCase())));
    if (!isAdmin) throw new NotFoundException();
    if (!this.admin.db) throw new ServiceUnavailableException('Admin database is not configured');
    if (this.admin.require2fa && !u.twoFactor)
      throw new ForbiddenException({
        message: 'Platform admin access requires two-factor authentication',
        error: 'admin_2fa_required',
      });
  }

  private async authenticateKey(req: AuthedRequest, scope?: string): Promise<boolean> {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    const parsed = m ? parseKey(m[1]!) : null;
    if (!parsed) throw new UnauthorizedException();
    const res = await this.db.execute<{
      id: string;
      organization_id: string;
      project_id: string;
      environment_id: string;
      key_hash: Buffer;
      scopes: string[];
      expires_at: Date | string | null;
      revoked_at: Date | string | null;
    }>(sql`select * from api_key_lookup(${parsed.prefix})`);
    const row = res.rows[0];
    // Same error for unknown prefix, bad secret, revoked and expired keys: no oracle.
    if (
      !row ||
      !verifySecret(this.pepper, parsed.secret, row.key_hash) ||
      row.revoked_at ||
      (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())
    ) {
      throw new UnauthorizedException();
    }
    if (scope && !row.scopes.includes(scope)) throw new ForbiddenException();
    req.principal = {
      type: 'api_key',
      orgId: row.organization_id,
      projectId: row.project_id,
      environmentId: row.environment_id,
      keyId: row.id,
      scopes: row.scopes,
    };
    void withTenant(this.db, { orgId: row.organization_id }, (tx) =>
      tx
        .update(schema.apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(schema.apiKeys.id, row.id)),
    ).catch(() => undefined);
    return true;
  }
}
