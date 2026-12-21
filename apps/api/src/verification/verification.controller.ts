import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, schema, sql, uuidv7, withTenant, type Db, type Tx } from '@ddotmail/db';
import {
  renderVerificationEmail,
  resendVerificationSchema,
  startVerificationSchema,
  submitEmailSchema,
  VERIFICATION_LIMITS as L,
  verifyVerificationSchema,
  type StartVerificationInput,
  type VerifyVerificationInput,
} from '@ddotmail/shared';
import {
  AccountSuspendedError,
  DomainNotVerifiedError,
  InvalidEnvironmentError,
  QuotaExceededError,
  submitEmail,
  TemplateRejectedError,
} from '@ddotmail/engine';
import { ApiKeyAccess, CurrentPrincipal, type Principal } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { writeAudit } from '../audit/audit.js';
import { DB } from '../auth/tokens.js';
import { VERIFICATION_PEPPER } from './tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERIC_FAILURE = {
  error: 'invalid_or_expired',
  message: 'The code or link is invalid or has expired.',
};

type KeyPrincipal = Extract<Principal, { type: 'api_key' }>;
function keyPrincipal(p: Principal): KeyPrincipal {
  if (p.type !== 'api_key') throw new UnauthorizedException();
  return p;
}

class RateLimited extends Error {
  constructor(
    readonly scope: 'address' | 'api_key' | 'verification',
    readonly retryAfter: number,
  ) {
    super('Too many verification emails requested; retry later.');
  }
}

export const hashSecret = (pepper: string, kind: 'code' | 'token', id: string, value: string) =>
  createHmac('sha256', pepper).update(`${kind}:${id}:${value}`).digest();

const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

function newSecrets(pepper: string, id: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const secret = randomBytes(32).toString('base64url');
  return {
    code,
    token: `${id}.${secret}`,
    codeHash: hashSecret(pepper, 'code', id, code),
    tokenHash: hashSecret(pepper, 'token', id, secret),
  };
}

function appNameOf(from: string, given?: string): string {
  if (given) return given;
  const m = /@([^>\s]+)>?\s*$/.exec(from);
  return m?.[1] ?? 'DdotsMail';
}

function linkFor(base: string | null, token: string): string | undefined {
  if (!base) return undefined;
  const u = new URL(base);
  u.searchParams.set('token', token);
  return u.toString();
}

/** Counts recent sends; must run in the same transaction as the insert, under the address lock. */
async function checkLimits(tx: Tx, p: KeyPrincipal, address: string): Promise<void> {
  const [a] = await tx
    .select({
      n: sql<number>`count(*) filter (where ${schema.emailVerificationSends.sentAt} > now() - interval '1 hour')::int`,
      last: sql<
        number | null
      >`extract(epoch from now() - max(${schema.emailVerificationSends.sentAt}))::float8`,
      oldest: sql<
        number | null
      >`extract(epoch from now() - min(${schema.emailVerificationSends.sentAt}) filter (where ${schema.emailVerificationSends.sentAt} > now() - interval '1 hour'))::float8`,
    })
    .from(schema.emailVerificationSends)
    .where(
      and(
        eq(schema.emailVerificationSends.projectId, p.projectId),
        eq(schema.emailVerificationSends.address, address),
      ),
    );
  if (a?.last != null && a.last < L.minSecondsBetweenSends)
    throw new RateLimited('address', Math.ceil(L.minSecondsBetweenSends - a.last));
  if ((a?.n ?? 0) >= L.maxSendsPerAddressPerHour)
    throw new RateLimited('address', Math.max(1, Math.ceil(3600 - (a?.oldest ?? 0))));
  const [k] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.emailVerificationSends)
    .where(
      and(
        eq(schema.emailVerificationSends.apiKeyId, p.keyId),
        sql`${schema.emailVerificationSends.sentAt} > now() - interval '1 minute'`,
      ),
    );
  if ((k?.n ?? 0) >= L.maxSendsPerKeyPerMinute) throw new RateLimited('api_key', 60);
}

const lockAddress = (tx: Tx, p: KeyPrincipal, address: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${p.projectId}:${address}`}, 0))`,
  );

@Controller('v1/verifications')
export class VerificationsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VERIFICATION_PEPPER) private readonly pepper: string,
  ) {}

  /** Sends the verification email through the normal engine (quota, suppression, domain checks apply). */
  private async deliver(
    p: KeyPrincipal,
    v: { id: string; from: string; to: string; appName: string; link: string | null; ttl: number },
    secrets: { code: string; token: string },
    seq: number,
  ) {
    const mail = renderVerificationEmail({
      appName: v.appName,
      code: secrets.code,
      link: linkFor(v.link, secrets.token),
      ttlMinutes: v.ttl / 60,
    });
    const input = submitEmailSchema.parse({
      from: v.from,
      to: [v.to],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      tags: [{ name: 'type', value: 'verification' }],
    });
    try {
      await submitEmail(
        this.db,
        {
          orgId: p.orgId,
          projectId: p.projectId,
          environmentId: p.environmentId,
          apiKeyId: p.keyId,
          idempotencyKey: `verification-${v.id}-${seq}`,
        },
        input,
      );
    } catch (e) {
      throw mapSubmitError(e);
    }
  }

  @Post()
  @ApiKeyAccess('emails:send')
  async start(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodPipe(startVerificationSchema)) input: StartVerificationInput,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = keyPrincipal(principal);
    const address = input.to.toLowerCase();
    const id = uuidv7();
    const s = newSecrets(this.pepper, id);
    const appName = appNameOf(input.from, input.app_name);
    const expiresAt = new Date(Date.now() + input.ttl_seconds * 1000);
    try {
      await withTenant(this.db, { orgId: p.orgId }, async (tx) => {
        await lockAddress(tx, p, address);
        await checkLimits(tx, p, address);
        await tx.insert(schema.emailVerifications).values({
          id,
          organizationId: p.orgId,
          projectId: p.projectId,
          environmentId: p.environmentId,
          address,
          fromAddress: input.from,
          appName,
          linkUrl: input.link_url ?? null,
          codeHash: s.codeHash,
          tokenHash: s.tokenHash,
          expiresAt,
          ttlSeconds: input.ttl_seconds,
          maxAttempts: L.maxCodeAttempts,
          sendCount: 1,
        });
        await tx.insert(schema.emailVerificationSends).values({
          organizationId: p.orgId,
          projectId: p.projectId,
          environmentId: p.environmentId,
          verificationId: id,
          apiKeyId: p.keyId,
          address,
        });
        await writeAudit(tx, {
          orgId: p.orgId,
          actor: { type: 'api_key', keyId: p.keyId },
          action: 'verification.started',
          targetType: 'email_verification',
          targetId: id,
          metadata: { domain: address.split('@')[1] },
        });
      });
    } catch (e) {
      throw this.mapLimit(e, reply);
    }
    try {
      await this.deliver(
        p,
        {
          id,
          from: input.from,
          to: address,
          appName,
          link: input.link_url ?? null,
          ttl: input.ttl_seconds,
        },
        s,
        1,
      );
    } catch (e) {
      await this.release(p, id);
      throw e;
    }
    void reply.status(202);
    return {
      data: {
        id,
        to: address,
        expires_at: expiresAt.toISOString(),
        resend_available_at: new Date(Date.now() + L.minSecondsBetweenSends * 1000).toISOString(),
      },
    };
  }

  @Post('verify')
  @HttpCode(200)
  @ApiKeyAccess('emails:send')
  async verify(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodPipe(verifyVerificationSchema)) input: VerifyVerificationInput,
  ) {
    const p = keyPrincipal(principal);
    let id = input.id ?? '';
    let kind: 'code' | 'token' = 'code';
    let value = input.code ?? '';
    if (input.token !== undefined) {
      kind = 'token';
      const dot = input.token.indexOf('.');
      id = dot > 0 ? input.token.slice(0, dot) : '';
      value = dot > 0 ? input.token.slice(dot + 1) : '';
    }
    if (!UUID.test(id)) {
      // Same work and same answer as any other failure.
      hashSecret(this.pepper, kind, '0', value);
      throw new HttpException(GENERIC_FAILURE, 400);
    }
    const supplied = hashSecret(this.pepper, kind, id, value);
    const V = schema.emailVerifications;
    const result = await withTenant(this.db, { orgId: p.orgId }, async (tx) => {
      const rows = await tx.execute<{
        address: string;
        code_hash: Buffer;
        token_hash: Buffer;
        live: boolean;
        attempts: number;
        max_attempts: number;
      }>(sql`select address, code_hash, token_hash, attempts, max_attempts,
               (verified_at is null and expires_at > now()) as live
             from ${V}
             where id = ${id} and organization_id = ${p.orgId} and project_id = ${p.projectId}
               and environment_id = ${p.environmentId}
             for update`);
      const row = rows.rows[0];
      if (!row || !row.live || row.attempts >= row.max_attempts) return null;
      const expected = kind === 'code' ? row.code_hash : row.token_hash;
      if (!safeEqual(Buffer.from(expected), supplied)) {
        await tx
          .update(V)
          .set({ attempts: sql`${V.attempts} + 1` })
          .where(eq(V.id, id));
        return null;
      }
      const [done] = await tx
        .update(V)
        .set({ verifiedAt: sql`now()` })
        .where(eq(V.id, id))
        .returning({ at: V.verifiedAt });
      await writeAudit(tx, {
        orgId: p.orgId,
        actor: { type: 'api_key', keyId: p.keyId },
        action: 'verification.verified',
        targetType: 'email_verification',
        targetId: id,
        metadata: { method: kind },
      });
      return { address: row.address, at: done!.at! };
    });
    if (!result) throw new HttpException(GENERIC_FAILURE, 400);
    return {
      data: {
        id,
        verified: true,
        address: result.address,
        verified_at: result.at.toISOString(),
      },
    };
  }

  @Post(':id/resend')
  @ApiKeyAccess('emails:send')
  async resend(
    @CurrentPrincipal() principal: Principal,
    @Param('id') id: string,
    @Body(new ZodPipe(resendVerificationSchema)) _body: object,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = keyPrincipal(principal);
    if (!UUID.test(id)) throw new NotFoundException();
    const V = schema.emailVerifications;
    const s = newSecrets(this.pepper, id);
    let v:
      | {
          address: string;
          from: string;
          appName: string;
          link: string | null;
          ttl: number;
          seq: number;
        }
      | undefined;
    try {
      v = await withTenant(this.db, { orgId: p.orgId }, async (tx) => {
        const [row] = await tx
          .select()
          .from(V)
          .where(
            and(
              eq(V.id, id),
              eq(V.organizationId, p.orgId),
              eq(V.projectId, p.projectId),
              eq(V.environmentId, p.environmentId),
            ),
          )
          .for('update');
        if (!row) return undefined;
        await lockAddress(tx, p, row.address);
        if (row.verifiedAt)
          throw new HttpException(
            { error: 'already_verified', message: 'This address is already verified.' },
            409,
          );
        if (row.sendCount >= L.maxSendsPerVerification) throw new RateLimited('verification', 3600);
        await checkLimits(tx, p, row.address);
        await tx
          .update(V)
          .set({
            codeHash: s.codeHash,
            tokenHash: s.tokenHash,
            attempts: 0,
            sendCount: row.sendCount + 1,
            expiresAt: new Date(Date.now() + row.ttlSeconds * 1000),
          })
          .where(eq(V.id, id));
        await tx.insert(schema.emailVerificationSends).values({
          organizationId: p.orgId,
          projectId: p.projectId,
          environmentId: p.environmentId,
          verificationId: id,
          apiKeyId: p.keyId,
          address: row.address,
        });
        await writeAudit(tx, {
          orgId: p.orgId,
          actor: { type: 'api_key', keyId: p.keyId },
          action: 'verification.resent',
          targetType: 'email_verification',
          targetId: id,
          metadata: { domain: row.address.split('@')[1] },
        });
        return {
          address: row.address,
          from: row.fromAddress,
          appName: row.appName,
          link: row.linkUrl,
          ttl: row.ttlSeconds,
          seq: row.sendCount + 1,
        };
      });
    } catch (e) {
      throw this.mapLimit(e, reply);
    }
    if (!v) throw new NotFoundException();
    await this.deliver(
      p,
      { id, from: v.from, to: v.address, appName: v.appName, link: v.link, ttl: v.ttl },
      s,
      v.seq,
    );
    void reply.status(202);
    return {
      data: {
        id,
        to: v.address,
        expires_at: new Date(Date.now() + v.ttl * 1000).toISOString(),
        resend_available_at: new Date(Date.now() + L.minSecondsBetweenSends * 1000).toISOString(),
      },
    };
  }

  /** The email was never accepted: forget the reservation so it does not eat the caller's limits. */
  private async release(p: KeyPrincipal, id: string) {
    await withTenant(this.db, { orgId: p.orgId }, (tx) =>
      tx.delete(schema.emailVerifications).where(eq(schema.emailVerifications.id, id)),
    ).catch(() => undefined);
  }

  private mapLimit(e: unknown, reply: FastifyReply): unknown {
    if (!(e instanceof RateLimited)) return e;
    void reply.header('retry-after', String(e.retryAfter));
    return new HttpException(
      {
        error: 'rate_limited',
        message: e.message,
        extensions: { scope: e.scope, retry_after: e.retryAfter },
      },
      429,
    );
  }
}

function mapSubmitError(e: unknown): unknown {
  if (e instanceof TemplateRejectedError)
    return new HttpException({ error: e.code, message: e.message }, 422);
  if (e instanceof DomainNotVerifiedError)
    return new HttpException({ error: 'domain_not_verified', message: e.message }, 403);
  if (e instanceof QuotaExceededError)
    return new HttpException(
      {
        error: 'quota_exceeded',
        message: e.message,
        extensions: { scope: e.scope, limit: e.limit, reset_at: e.resetAt.toISOString() },
      },
      429,
    );
  if (e instanceof AccountSuspendedError)
    return new HttpException({ error: 'account_suspended', message: e.message }, 403);
  if (e instanceof InvalidEnvironmentError) return new UnauthorizedException();
  return e;
}
