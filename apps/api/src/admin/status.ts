import { eq, schema, type Db } from '@ddotmail/db';
import type { AdminOpts } from './admin-opts.js';

export type AdminStatus = { isAdmin: boolean; twoFactor: boolean; dbReady: boolean };

/** Platform-admin standing of one user: flag or verified bootstrap email, not disabled. */
export async function adminStatus(db: Db, opts: AdminOpts, userId: string): Promise<AdminStatus> {
  const [u] = await db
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
    !!u && !u.disabledAt && (u.flag || (u.verified && opts.emails.includes(u.email.toLowerCase())));
  return { isAdmin, twoFactor: !!u?.twoFactor, dbReady: !!opts.db };
}
