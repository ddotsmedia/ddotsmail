import { schema, type Tx } from '@ddotmail/db';

export type AuditActor =
  | { type: 'user'; userId: string }
  | { type: 'api_key'; keyId: string }
  | { type: 'system' | 'admin'; userId?: string };

export type AuditEvent = {
  orgId: string;
  actor: AuditActor;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
};

const FORBIDDEN_KEYS = /secret|token|password|key_?hash|authorization/i;

/** Drops anything that looks like a credential before it is persisted. */
export function sanitize(meta: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (FORBIDDEN_KEYS.test(k)) continue;
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) ? sanitize(v as Record<string, unknown>) : v;
  }
  return out;
}

/** Must be called inside withTenant (same transaction as the change it records). */
export async function writeAudit(tx: Tx, e: AuditEvent): Promise<void> {
  await tx.insert(schema.auditLogs).values({
    organizationId: e.orgId,
    actorType: e.actor.type,
    actorUserId: 'userId' in e.actor ? (e.actor.userId ?? null) : null,
    action: e.action,
    targetType: e.targetType ?? null,
    targetId: e.targetId ?? null,
    metadata: sanitize({
      ...(e.actor.type === 'api_key' ? { keyId: e.actor.keyId } : {}),
      ...e.metadata,
    }),
    ip: e.ip ?? null,
  });
}
