export * from './client.js';
export * from './tenant.js';
export * from './migrate.js';
export * from './uuid.js';
export * as schema from './schema.js';
export { ROLES, type Role, TENANT_TABLES } from './schema.js';
// Re-exported so consumers share this package's single drizzle-orm instance (avoids duplicate-type errors).
export {
  and,
  eq,
  ne,
  or,
  sql,
  isNull,
  isNotNull,
  desc,
  asc,
  inArray,
  lt,
  gt,
  lte,
  gte,
  ilike,
} from 'drizzle-orm';
export * from './migrate-status.js';
