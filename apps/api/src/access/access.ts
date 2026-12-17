import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ApiScope, Permission, Role } from '@ddotmail/shared';

export const ACCESS_KEY = 'ddotmail:access';

export type AccessRule =
  | { kind: 'public' }
  /** Any signed-in user, no organization context (e.g. list my organizations). */
  | { kind: 'session' }
  /** Signed-in member of :orgId holding the permission. */
  | { kind: 'org'; permission: Permission }
  /** Bearer API key bound to one environment, optionally requiring a scope. */
  | { kind: 'apikey'; scope?: ApiScope }
  /** Signed-in platform operator (users.is_platform_admin or bootstrap email), 2FA enforced. */
  | { kind: 'platform_admin' };

export const Public = () => SetMetadata(ACCESS_KEY, { kind: 'public' } satisfies AccessRule);
export const SessionOnly = () => SetMetadata(ACCESS_KEY, { kind: 'session' } satisfies AccessRule);
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ACCESS_KEY, { kind: 'org', permission } satisfies AccessRule);

export const PlatformAdmin = () =>
  SetMetadata(ACCESS_KEY, { kind: 'platform_admin' } satisfies AccessRule);

export const ApiKeyAccess = (scope?: ApiScope) =>
  SetMetadata(ACCESS_KEY, { kind: 'apikey', ...(scope ? { scope } : {}) } satisfies AccessRule);

export type Principal =
  | { type: 'user'; userId: string; orgId?: string; role?: Role; platformAdmin?: boolean }
  | {
      type: 'api_key';
      orgId: string;
      projectId: string;
      environmentId: string;
      keyId: string;
      scopes: string[];
    };

export type AuthedRequest = { principal?: Principal } & import('fastify').FastifyRequest;

export const CurrentPrincipal = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.principal) throw new Error('principal missing: route is not guarded');
    return req.principal;
  },
);

/** The user principal of an org-scoped route (guard guarantees orgId and role). */
export type OrgUser = { type: 'user'; userId: string; orgId: string; role: Role };
export const CurrentOrgUser = createParamDecorator((_: unknown, ctx: ExecutionContext): OrgUser => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (!p || p.type !== 'user' || !p.orgId || !p.role) throw new Error('org user principal missing');
  return p as OrgUser;
});

/** The platform admin principal (guard guarantees it). */
export type AdminUser = { type: 'user'; userId: string; platformAdmin: true };
export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminUser => {
  const p = ctx.switchToHttp().getRequest<AuthedRequest>().principal;
  if (!p || p.type !== 'user' || !p.platformAdmin) throw new Error('admin principal missing');
  return p as AdminUser;
});
