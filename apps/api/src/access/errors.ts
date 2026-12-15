import { ConflictException } from '@nestjs/common';

type PgLike = { code?: string; cause?: PgLike };

export function pgCode(e: unknown): string | undefined {
  const err = e as PgLike;
  return err?.code ?? err?.cause?.code;
}

/** Maps a unique-violation to 409; rethrows everything else. */
export function conflictOnDuplicate(e: unknown, message: string): never {
  if (pgCode(e) === '23505') throw new ConflictException({ error: 'conflict', message });
  throw e;
}
