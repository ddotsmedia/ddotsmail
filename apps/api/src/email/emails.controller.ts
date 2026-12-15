import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { and, asc, desc, eq, lt, or, schema, withTenant, type Db } from '@ddotmail/db';
import { submitEmailSchema, type SubmitEmailInput } from '@ddotmail/shared';
import { ApiKeyAccess, CurrentPrincipal, type Principal } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { DB } from '../auth/tokens.js';
import {
  AccountSuspendedError,
  DomainNotVerifiedError,
  QuotaExceededError,
  IdempotencyConflictError,
  InvalidEnvironmentError,
  submitEmail,
  TemplateRejectedError,
} from '@ddotmail/engine';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEM_RE = /^[\x21-\x7e]{1,255}$/;

type KeyPrincipal = Extract<Principal, { type: 'api_key' }>;
function keyPrincipal(p: Principal): KeyPrincipal {
  if (p.type !== 'api_key') throw new UnauthorizedException();
  return p;
}

@Controller('v1/emails')
export class EmailsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post()
  @ApiKeyAccess('emails:send')
  async send(
    @CurrentPrincipal() principal: Principal,
    @Body(new ZodPipe(submitEmailSchema)) input: SubmitEmailInput,
    @Headers('idempotency-key') idem: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = keyPrincipal(principal);
    if (idem !== undefined && !IDEM_RE.test(idem)) {
      throw new BadRequestException({
        error: 'invalid_idempotency_key',
        message: 'Idempotency-Key must be 1-255 printable ASCII characters',
      });
    }
    try {
      const r = await submitEmail(
        this.db,
        {
          orgId: p.orgId,
          projectId: p.projectId,
          environmentId: p.environmentId,
          apiKeyId: p.keyId,
          idempotencyKey: idem,
        },
        input,
      );
      void reply.status(r.httpStatus);
      if (r.replayed) void reply.header('idempotent-replayed', 'true');
      return { data: r.body };
    } catch (e) {
      if (e instanceof IdempotencyConflictError) {
        throw new HttpException({ error: 'idempotency_conflict', message: e.message }, 422);
      }
      if (e instanceof TemplateRejectedError) {
        throw new HttpException(
          { error: e.code, message: e.message },
          e.code === 'template_not_found' ? 404 : 422,
        );
      }
      if (e instanceof DomainNotVerifiedError) {
        throw new HttpException({ error: 'domain_not_verified', message: e.message }, 403);
      }
      if (e instanceof QuotaExceededError) {
        void reply.header(
          'retry-after',
          String(Math.max(1, Math.ceil((e.resetAt.getTime() - Date.now()) / 1000))),
        );
        throw new HttpException(
          {
            error: 'quota_exceeded',
            message: e.message,
            extensions: { scope: e.scope, limit: e.limit, reset_at: e.resetAt.toISOString() },
          },
          429,
        );
      }
      if (e instanceof AccountSuspendedError)
        throw new HttpException({ error: 'account_suspended', message: e.message }, 403);
      if (e instanceof InvalidEnvironmentError) throw new UnauthorizedException();
      throw e;
    }
  }

  @Get()
  @ApiKeyAccess('emails:read')
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ) {
    const p = keyPrincipal(principal);
    const limit = Math.min(Math.max(Number.parseInt(limitRaw ?? '20', 10) || 20, 1), 100);
    let after: { at: Date; id: string } | undefined;
    if (cursor) {
      const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
      if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at)))
        throw new BadRequestException('invalid cursor');
      after = { at: new Date(at), id };
    }
    const m = schema.emailMessages;
    const rows = await withTenant(this.db, { orgId: p.orgId }, (tx) =>
      tx
        .select({
          id: m.id,
          status: m.status,
          from: m.fromAddress,
          subject: m.subject,
          stream: m.stream,
          createdAt: m.createdAt,
        })
        .from(m)
        .where(
          and(
            eq(m.organizationId, p.orgId),
            eq(m.environmentId, p.environmentId),
            after
              ? or(lt(m.createdAt, after.at), and(eq(m.createdAt, after.at), lt(m.id, after.id)))
              : undefined,
          ),
        )
        .orderBy(desc(m.createdAt), desc(m.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page,
      next_cursor:
        rows.length > limit && last
          ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url')
          : null,
    };
  }

  @Get(':messageId')
  @ApiKeyAccess('emails:read')
  async get(@CurrentPrincipal() principal: Principal, @Param('messageId') messageId: string) {
    const p = keyPrincipal(principal);
    if (!UUID.test(messageId)) throw new NotFoundException();
    const m = schema.emailMessages;
    return withTenant(this.db, { orgId: p.orgId }, async (tx) => {
      const [msg] = await tx
        .select()
        .from(m)
        .where(
          and(
            eq(m.organizationId, p.orgId),
            eq(m.environmentId, p.environmentId),
            eq(m.id, messageId),
          ),
        );
      if (!msg) throw new NotFoundException();
      const rec = await tx
        .select({
          id: schema.emailRecipients.id,
          address: schema.emailRecipients.address,
          type: schema.emailRecipients.type,
          state: schema.emailRecipients.state,
        })
        .from(schema.emailRecipients)
        .where(
          and(
            eq(schema.emailRecipients.organizationId, p.orgId),
            eq(schema.emailRecipients.messageId, messageId),
          ),
        )
        .orderBy(asc(schema.emailRecipients.id));
      return {
        data: {
          id: msg.id,
          status: msg.status,
          stream: msg.stream,
          from: msg.fromAddress,
          reply_to: msg.replyTo,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          headers: msg.headers,
          tags: msg.tags,
          scheduled_at: msg.scheduledAt,
          created_at: msg.createdAt,
          recipients: rec,
        },
      };
    });
  }

  @Get(':messageId/events')
  @ApiKeyAccess('emails:read')
  async events(@CurrentPrincipal() principal: Principal, @Param('messageId') messageId: string) {
    const p = keyPrincipal(principal);
    if (!UUID.test(messageId)) throw new NotFoundException();
    const e = schema.emailEvents;
    return withTenant(this.db, { orgId: p.orgId }, async (tx) => {
      const [msg] = await tx
        .select({ id: schema.emailMessages.id })
        .from(schema.emailMessages)
        .where(
          and(
            eq(schema.emailMessages.organizationId, p.orgId),
            eq(schema.emailMessages.environmentId, p.environmentId),
            eq(schema.emailMessages.id, messageId),
          ),
        );
      if (!msg) throw new NotFoundException();
      const rows = await tx
        .select({
          id: e.id,
          recipientId: e.recipientId,
          type: e.type,
          occurredAt: e.occurredAt,
          source: e.source,
        })
        .from(e)
        .where(and(eq(e.organizationId, p.orgId), eq(e.messageId, messageId)))
        .orderBy(asc(e.seq));
      return { data: rows };
    });
  }
}
