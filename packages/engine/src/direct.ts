import { and, eq, isNull, schema, type Db } from '@ddotmail/db';
import type { DkimKey, ProviderSendRequest } from '@ddotmail/providers';
import { verpAddress } from './bounces/verp.js';
import { openSecret } from './webhooks/crypto.js';

export type DirectDepsConfig = {
  db: Db;
  /** Opens sealed DKIM keys and signs VERP addresses. */
  authSecret: string;
  bounceDomain: string;
  /** Key for the platform's own domain (account emails), when not stored as a customer domain. */
  platformDkim?: DkimKey;
};

/**
 * DKIM key lookup and per-recipient return path for the direct delivery adapter. Customer mail is
 * signed only with a verified domain of the same organization; a cache keeps keys for 5 minutes.
 */
export function createDirectDeps(c: DirectDepsConfig) {
  const cache = new Map<string, { at: number; key: DkimKey | null }>();
  return {
    async dkimFor(req: ProviderSendRequest, fromDomain: string): Promise<DkimKey | null> {
      const p = c.platformDkim;
      if (p && fromDomain === p.domainName) return p;
      if (!req.organizationId) return null;
      const k = `${req.organizationId}:${fromDomain}`;
      const hit = cache.get(k);
      if (hit && Date.now() - hit.at < 5 * 60_000) return hit.key;
      const [d] = await c.db
        .select({ selector: schema.domains.dkimSelector, enc: schema.domains.dkimPrivateKeyEnc })
        .from(schema.domains)
        .where(
          and(
            eq(schema.domains.organizationId, req.organizationId),
            eq(schema.domains.name, fromDomain),
            eq(schema.domains.status, 'verified'),
            isNull(schema.domains.deletedAt),
          ),
        );
      const key = d
        ? {
            domainName: fromDomain,
            keySelector: d.selector,
            privateKey: openSecret(d.enc, c.authSecret),
          }
        : null;
      cache.set(k, { at: Date.now(), key });
      return key;
    },
    returnPath(req: ProviderSendRequest, address: string): string {
      const id = req.recipientIds?.[address.toLowerCase()];
      return id ? verpAddress(id, c.authSecret, c.bounceDomain) : `postmaster@${c.bounceDomain}`;
    },
  };
}
