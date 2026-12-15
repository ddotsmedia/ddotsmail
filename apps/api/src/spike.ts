// T1.2 toolchain spike: proves Drizzle, Zod 4 and the shared config package compile together.
import { sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { z } from 'zod';

export const spikeTable = pgTable('spike', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
});

export const spikeSchema = z.object({ name: z.string().min(1) });
export const spikeQuery = sql`select 1`;
