import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql, type Db } from '@ddotmail/db';

export const smtpPepper = (authSecret: string) =>
  createHmac('sha256', authSecret).update('ddotmail/smtp-pepper').digest('hex');

export const hashSmtpPassword = (pepper: string, password: string) =>
  createHmac('sha256', pepper).update(password).digest();

/** 256-bit random password, shown once; only its HMAC is stored. */
export function generateSmtpCredential(pepper: string) {
  const username = `smtp_${randomBytes(6).toString('hex')}`;
  const password = randomBytes(32).toString('base64url');
  return { username, password, hash: hashSmtpPassword(pepper, password) };
}

export type SmtpPrincipal = {
  credentialId: string;
  orgId: string;
  projectId: string;
  environmentId: string;
};

const DUMMY = Buffer.alloc(32);

/** Constant-work check: an unknown user costs the same HMAC and compare as a wrong password. */
export async function authenticateSmtp(
  db: Db,
  pepper: string,
  username: string,
  password: string,
  now: Date = new Date(),
): Promise<SmtpPrincipal | null> {
  const given = hashSmtpPassword(pepper, password);
  const rows =
    username.length <= 64
      ? (
          await db.execute<{
            id: string;
            organization_id: string;
            project_id: string;
            environment_id: string;
            password_hash: Buffer;
            expires_at: Date | null;
            revoked_at: Date | null;
          }>(sql`select * from smtp_credential_lookup(${username})`)
        ).rows
      : [];
  const row = rows[0];
  const stored = row ? Buffer.from(row.password_hash) : DUMMY;
  const same = stored.length === given.length && timingSafeEqual(stored, given);
  if (!row || !same || row.revoked_at || (row.expires_at && new Date(row.expires_at) <= now))
    return null;
  return {
    credentialId: row.id,
    orgId: row.organization_id,
    projectId: row.project_id,
    environmentId: row.environment_id,
  };
}
