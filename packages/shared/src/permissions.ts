export const ROLES = ['owner', 'admin', 'developer', 'viewer', 'billing'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'org:read',
  'org:update',
  'org:delete',
  'member:read',
  'member:manage',
  'project:read',
  'project:create',
  'project:update',
  'project:delete',
  'environment:read',
  'environment:create',
  'apikey:read',
  'apikey:create',
  'apikey:revoke',
  'audit:read',
  'webhook:read',
  'webhook:manage',
  'suppression:read',
  'suppression:manage',
  'domain:read',
  'domain:manage',
  'template:read',
  'template:manage',
  'billing:read',
  'billing:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL: readonly Permission[] = PERMISSIONS;

/** The single source of truth for who may do what. Anything not listed is denied. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: ALL,
  admin: ALL.filter((p) => p !== 'org:delete' && p !== 'billing:manage'),
  developer: [
    'org:read',
    'member:read',
    'project:read',
    'project:create',
    'project:update',
    'environment:read',
    'environment:create',
    'apikey:read',
    'apikey:create',
    'apikey:revoke',
    'webhook:read',
    'webhook:manage',
    'suppression:read',
    'suppression:manage',
    'domain:read',
    'domain:manage',
    'template:read',
    'template:manage',
  ],
  viewer: [
    'org:read',
    'member:read',
    'project:read',
    'environment:read',
    'apikey:read',
    'webhook:read',
    'suppression:read',
    'domain:read',
    'template:read',
  ],
  billing: ['org:read', 'member:read', 'billing:read', 'billing:manage'],
};

export function isRole(v: unknown): v is Role {
  return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}

export function can(role: string, permission: Permission): boolean {
  return isRole(role) && ROLE_PERMISSIONS[role].includes(permission);
}

export const API_SCOPES = [
  'emails:send',
  'emails:read',
  'domains:read',
  'domains:write',
  'webhooks:write',
  'templates:read',
  'templates:write',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];
