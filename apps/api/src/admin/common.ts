import { BadRequestException, NotFoundException } from '@nestjs/common';
import { schema, type Db, type Tx } from '@ddotmail/db';
import { sanitize } from '../audit/audit.js';
import type { AdminOpts } from './admin-opts.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const uuid404 = (v: string | undefined): string => {
  if (!v || !UUID.test(v)) throw new NotFoundException();
  return v;
};

export const optUuid = (v: string | undefined, name: string): string | undefined => {
  if (v === undefined || v === '') return undefined;
  if (!UUID.test(v)) throw new BadRequestException(`${name} must be a UUID`);
  return v;
};

/** limit (1-100, default 50) and offset (>= 0) from the query string. */
export function page(q: { limit?: string; offset?: string }) {
  const limit = Math.min(Math.max(Number.parseInt(q.limit ?? '50', 10) || 50, 1), 100);
  const offset = Math.max(Number.parseInt(q.offset ?? '0', 10) || 0, 0);
  return { limit, offset };
}

/** Escapes LIKE wildcards in user search text. */
export const like = (q: string) => `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The admin connection; the guard already returned 503 when it is missing. */
export const adminDb = (o: AdminOpts): Db => {
  if (!o.db) throw new Error('admin db missing');
  return o.db;
};

/** Every admin mutation is recorded in the same transaction, as actor type 'admin'. */
export async function adminAudit(
  tx: Tx | Db,
  e: {
    adminId: string;
    orgId?: string | null;
    action: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(schema.auditLogs).values({
    organizationId: e.orgId ?? null,
    actorType: 'admin',
    actorUserId: e.adminId,
    action: `admin.${e.action}`,
    targetType: e.targetType,
    targetId: e.targetId,
    metadata: sanitize(e.metadata ?? {}),
  });
}
