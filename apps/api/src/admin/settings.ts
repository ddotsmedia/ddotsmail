import { eq, schema, sql, type Db } from '@ddotmail/db';

export type Announcement = { text: string; level: 'info' | 'warning' } | null;

export async function getSetting<T>(db: Db, key: string): Promise<T | undefined> {
  const [row] = await db
    .select({ value: schema.platformSettings.value })
    .from(schema.platformSettings)
    .where(eq(schema.platformSettings.key, key));
  return row?.value as T | undefined;
}

export async function putSetting(
  db: Pick<Db, 'insert'>,
  key: string,
  value: unknown,
  userId: string,
): Promise<void> {
  // JSON null must be stored as the jsonb literal, not SQL NULL (the column is NOT NULL).
  const v = (value === null ? sql`'null'::jsonb` : value) as never;
  await db
    .insert(schema.platformSettings)
    .values({ key, value: v, updatedBy: userId })
    .onConflictDoUpdate({
      target: schema.platformSettings.key,
      set: { value: v, updatedBy: userId, updatedAt: sql`now()` },
    });
}

/** Runtime signup switch (default open). The SIGNUP_ENABLED=false env still wins inside Better Auth. */
export async function isSignupOpen(db: Db): Promise<boolean> {
  return (await getSetting<boolean>(db, 'signup_open')) !== false;
}
