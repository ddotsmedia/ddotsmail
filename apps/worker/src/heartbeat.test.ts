import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '@ddotmail/db';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';
import { HEARTBEAT_KEY, writeHeartbeat } from './heartbeat.js';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.close();
});

describe('worker heartbeat', () => {
  it('upserts one row, refreshing the timestamp, with names only', async () => {
    await writeHeartbeat(t.admin, { direct: true, providers: ['direct'] });
    await t.admin.execute(
      sql`update platform_settings set updated_at = now() - interval '1 hour' where key = ${HEARTBEAT_KEY}`,
    );
    await writeHeartbeat(t.admin, { direct: true, providers: ['direct', 'resend'] });
    const rows = (
      await t.admin.execute<{ age: number; value: unknown }>(
        sql`select extract(epoch from (now() - updated_at))::float as age, value from platform_settings where key = ${HEARTBEAT_KEY}`,
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.age).toBeLessThan(5);
    expect(rows[0]!.value).toEqual({ direct: true, providers: ['direct', 'resend'] });
  });
});
