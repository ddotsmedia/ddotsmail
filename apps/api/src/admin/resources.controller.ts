import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { and, asc, desc, eq, ilike, isNull, or, schema, sql } from '@ddotmail/db';
import { checkDomain, systemDnsResolver } from '@ddotmail/engine';
import { CurrentAdmin, PlatformAdmin, type AdminUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { ADMIN_OPTS } from '../auth/tokens.js';
import type { AdminOpts } from './admin-opts.js';
import { adminAudit, adminDb, like, optUuid, page, uuid404 } from './common.js';

type ListQ = { q?: string; org?: string; status?: string; limit?: string; offset?: string };

/** Name of the row's organization; `table` is the outer table name (subqueries must qualify it). */
const orgName = (table: string) =>
  sql<string>`(select o2.name from organizations o2 where o2.id = ${sql.raw(`"${table}"`)}.organization_id)`;

async function total(db: ReturnType<typeof adminDb>, table: never, where: unknown) {
  const rows = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(table)
    .where(where as never)) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}

@Controller('v1/admin/domains')
export class AdminDomainsController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  @Get()
  @PlatformAdmin()
  async list(@Query() q: ListQ) {
    const d = schema.domains;
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const where = and(
      isNull(d.deletedAt),
      q.q ? ilike(d.name, like(q.q)) : undefined,
      q.status ? eq(d.status, q.status) : undefined,
      org ? eq(d.organizationId, org) : undefined,
    );
    const data = await this.db
      .select({
        id: d.id,
        orgId: d.organizationId,
        orgName: orgName('domains'),
        name: d.name,
        status: d.status,
        failureReason: d.failureReason,
        verifiedAt: d.verifiedAt,
        lastCheckedAt: d.lastCheckedAt,
        nextCheckAt: d.nextCheckAt,
        createdAt: d.createdAt,
      })
      .from(d)
      .where(where)
      .orderBy(desc(d.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, total: await total(this.db, d as never, where), limit, offset };
  }

  /** Runs the DNS check now (server-side resolver) and returns the outcome. */
  @Post(':id/recheck')
  @HttpCode(200)
  @PlatformAdmin()
  async recheck(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    const [dom] = await this.db
      .select({ orgId: schema.domains.organizationId, name: schema.domains.name })
      .from(schema.domains)
      .where(and(eq(schema.domains.id, id), isNull(schema.domains.deletedAt)));
    if (!dom) throw new NotFoundException();
    const out = await checkDomain(
      this.db,
      dom.orgId,
      id,
      this.opts.dnsResolver ?? systemDnsResolver,
    );
    if (!out) throw new ConflictException('Domain cannot be checked (deleted or suspended)');
    await adminAudit(this.db, {
      adminId: a.userId,
      orgId: dom.orgId,
      action: 'domain.rechecked',
      targetType: 'domain',
      targetId: id,
      metadata: { name: dom.name, status: out.status },
    });
    return { data: { id, ...out } };
  }
}

@Controller('v1/admin/api-keys')
export class AdminApiKeysController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  @Get()
  @PlatformAdmin()
  async list(@Query() q: ListQ) {
    const k = schema.apiKeys;
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const where = and(
      q.q ? or(ilike(k.prefix, like(q.q)), ilike(k.name, like(q.q))) : undefined,
      org ? eq(k.organizationId, org) : undefined,
      q.status === 'active' ? isNull(k.revokedAt) : undefined,
      q.status === 'revoked' ? sql`${k.revokedAt} is not null` : undefined,
    );
    const data = await this.db
      .select({
        id: k.id,
        orgId: k.organizationId,
        orgName: orgName('api_keys'),
        projectId: k.projectId,
        environmentId: k.environmentId,
        name: k.name,
        prefix: k.prefix,
        scopes: k.scopes,
        lastUsedAt: k.lastUsedAt,
        expiresAt: k.expiresAt,
        revokedAt: k.revokedAt,
        createdAt: k.createdAt,
      })
      .from(k)
      .where(where)
      .orderBy(desc(k.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, total: await total(this.db, k as never, where), limit, offset };
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @PlatformAdmin()
  async revoke(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [key] = await tx
        .update(schema.apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(schema.apiKeys.id, id), isNull(schema.apiKeys.revokedAt)))
        .returning({ orgId: schema.apiKeys.organizationId, prefix: schema.apiKeys.prefix });
      if (!key) throw new NotFoundException('Key not found or already revoked');
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: key.orgId,
        action: 'apikey.revoked',
        targetType: 'api_key',
        targetId: id,
        metadata: { prefix: key.prefix },
      });
      return { data: { id, revoked: true } };
    });
  }
}

@Controller('v1/admin/emails')
export class AdminEmailsController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  /** Message log across all organizations. q matches a recipient address or the subject. */
  @Get()
  @PlatformAdmin()
  async list(@Query() q: ListQ) {
    const msg = schema.emailMessages;
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const where = and(
      org ? eq(msg.organizationId, org) : undefined,
      q.status ? eq(msg.status, q.status) : undefined,
      q.q
        ? or(
            ilike(msg.subject, like(q.q)),
            ilike(msg.fromAddress, like(q.q)),
            sql`exists (select 1 from email_recipients r where r.message_id = email_messages.id
                        and r.organization_id = email_messages.organization_id and r.address ilike ${like(q.q)})`,
          )
        : undefined,
    );
    const data = await this.db
      .select({
        id: msg.id,
        orgId: msg.organizationId,
        orgName: orgName('email_messages'),
        from: msg.fromAddress,
        subject: msg.subject,
        status: msg.status,
        source: msg.source,
        stream: msg.stream,
        createdAt: msg.createdAt,
        recipients: sql<number>`(select count(*)::int from email_recipients r where r.message_id = email_messages.id)`,
      })
      .from(msg)
      .where(where)
      .orderBy(desc(msg.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, limit, offset };
  }

  /** One message with recipients, events and provider attempts. Bodies are not returned. */
  @Get(':id')
  @PlatformAdmin()
  async get(@Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    const msg = schema.emailMessages;
    const [m] = await this.db
      .select({
        id: msg.id,
        orgId: msg.organizationId,
        projectId: msg.projectId,
        environmentId: msg.environmentId,
        from: msg.fromAddress,
        subject: msg.subject,
        status: msg.status,
        source: msg.source,
        stream: msg.stream,
        tags: msg.tags,
        createdAt: msg.createdAt,
      })
      .from(msg)
      .where(eq(msg.id, id));
    if (!m) throw new NotFoundException();
    const r = schema.emailRecipients;
    const recipients = await this.db
      .select({
        id: r.id,
        type: r.type,
        address: r.address,
        state: r.state,
        bounceType: r.bounceType,
        attemptCount: r.attemptCount,
        nextAttemptAt: r.nextAttemptAt,
      })
      .from(r)
      .where(eq(r.messageId, id));
    const e = schema.emailEvents;
    const events = await this.db
      .select({
        recipientId: e.recipientId,
        type: e.type,
        occurredAt: e.occurredAt,
        source: e.source,
        provider: e.provider,
      })
      .from(e)
      .where(eq(e.messageId, id))
      .orderBy(asc(e.seq));
    const p = schema.providerAttempts;
    const attempts = await this.db
      .select({
        recipientId: p.recipientId,
        attemptNo: p.attemptNo,
        provider: p.provider,
        outcome: p.outcome,
        httpStatus: p.httpStatus,
        providerErrorCode: p.providerErrorCode,
        startedAt: p.startedAt,
      })
      .from(p)
      .where(eq(p.messageId, id))
      .orderBy(asc(p.startedAt));
    return { data: { ...m, recipients, events, attempts } };
  }
}

@Controller('v1/admin/deliverability')
export class AdminDeliverabilityController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  /** Recent bounce and complaint events across organizations (type=bounced|complained). */
  @Get('events')
  @PlatformAdmin()
  async events(@Query() q: ListQ & { type?: string }) {
    const e = schema.emailEvents;
    const type = q.type ?? 'bounced';
    if (!['bounced', 'complained'].includes(type))
      throw new BadRequestException('type must be bounced or complained');
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const data = await this.db
      .select({
        orgId: e.organizationId,
        orgName: orgName('email_events'),
        messageId: e.messageId,
        type: e.type,
        occurredAt: e.occurredAt,
        provider: e.provider,
        address: sql<string>`(select address from email_recipients r where r.id = email_events.recipient_id)`,
        bounceType: sql<
          string | null
        >`(select bounce_type from email_recipients r where r.id = email_events.recipient_id)`,
      })
      .from(e)
      .where(and(eq(e.type, type), org ? eq(e.organizationId, org) : undefined))
      .orderBy(desc(e.occurredAt))
      .limit(limit)
      .offset(offset);
    return { data, limit, offset };
  }

  @Get('suppressions')
  @PlatformAdmin()
  async suppressions(@Query() q: ListQ) {
    const s = schema.suppressions;
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const where = and(
      q.q ? ilike(s.address, like(q.q)) : undefined,
      q.status ? eq(s.reason, q.status) : undefined,
      org ? eq(s.organizationId, org) : undefined,
    );
    const data = await this.db
      .select({
        id: s.id,
        orgId: s.organizationId,
        orgName: orgName('suppressions'),
        address: s.address,
        reason: s.reason,
        stream: s.stream,
        createdAt: s.createdAt,
      })
      .from(s)
      .where(where)
      .orderBy(desc(s.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, total: await total(this.db, s as never, where), limit, offset };
  }

  @Delete('suppressions/:id')
  @PlatformAdmin()
  async removeSuppression(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schema.suppressions)
        .where(eq(schema.suppressions.id, id))
        .returning({
          orgId: schema.suppressions.organizationId,
          address: schema.suppressions.address,
          reason: schema.suppressions.reason,
        });
      if (!row) throw new NotFoundException();
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: row.orgId,
        action: 'suppression.removed',
        targetType: 'suppression',
        targetId: id,
        metadata: { address: row.address, reason: row.reason },
      });
      return { data: { id, removed: true } };
    });
  }
}

const resolveBody = z.object({ state: z.enum(['reviewed', 'dismissed']) });
const manualFlagBody = z.object({
  org_id: z.uuid(),
  note: z.string().trim().min(3).max(1000),
});

@Controller('v1/admin/abuse-flags')
export class AdminAbuseController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  @Get()
  @PlatformAdmin()
  async list(@Query() q: ListQ) {
    const f = schema.abuseFlags;
    const { limit, offset } = page(q);
    const state = q.status ?? 'open';
    const data = await this.db
      .select({
        id: f.id,
        orgId: f.organizationId,
        orgName: orgName('abuse_flags'),
        orgStatus: sql<string>`(select o2.status from organizations o2 where o2.id = abuse_flags.organization_id)`,
        kind: f.kind,
        level: f.level,
        value: f.value,
        windowDays: f.windowDays,
        sample: f.sample,
        state: f.state,
        details: f.details,
        createdAt: f.createdAt,
        resolvedAt: f.resolvedAt,
      })
      .from(f)
      .where(state === 'all' ? undefined : eq(f.state, state))
      .orderBy(desc(f.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, limit, offset };
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @PlatformAdmin()
  async resolve(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(resolveBody)) b: z.infer<typeof resolveBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [flag] = await tx
        .update(schema.abuseFlags)
        .set({ state: b.state, resolvedAt: new Date(), resolvedBy: a.userId })
        .where(and(eq(schema.abuseFlags.id, id), eq(schema.abuseFlags.state, 'open')))
        .returning({ orgId: schema.abuseFlags.organizationId, kind: schema.abuseFlags.kind });
      if (!flag) throw new NotFoundException('Flag not found or already resolved');
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: flag.orgId,
        action: `abuse_flag.${b.state}`,
        targetType: 'abuse_flag',
        targetId: id,
        metadata: { kind: flag.kind },
      });
      return { data: { id, state: b.state } };
    });
  }

  /** Records a manual review note (e.g. a report from outside) against an organization. */
  @Post()
  @PlatformAdmin()
  async create(
    @CurrentAdmin() a: AdminUser,
    @Body(new ZodPipe(manualFlagBody)) b: z.infer<typeof manualFlagBody>,
  ) {
    return this.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, b.org_id));
      if (!org) throw new NotFoundException('Organization not found');
      const [flag] = await tx
        .insert(schema.abuseFlags)
        .values({
          organizationId: b.org_id,
          kind: 'manual',
          level: 'warning',
          value: 0,
          windowDays: 0,
          sample: 0,
          details: { note: b.note, by: a.userId },
        })
        .returning({ id: schema.abuseFlags.id });
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: b.org_id,
        action: 'abuse_flag.created',
        targetType: 'abuse_flag',
        targetId: flag!.id,
      });
      return { data: { id: flag!.id } };
    });
  }
}

@Controller('v1/admin/webhooks')
export class AdminWebhooksController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  /** Endpoint health: status, failure streak, pending and failed deliveries in the last 24 hours. */
  @Get()
  @PlatformAdmin()
  async list(@Query() q: ListQ) {
    const w = schema.webhookEndpoints;
    const { limit, offset } = page(q);
    const org = optUuid(q.org, 'org');
    const data = await this.db
      .select({
        id: w.id,
        orgId: w.organizationId,
        orgName: orgName('webhook_endpoints'),
        url: w.url,
        status: w.status,
        consecutiveFailures: w.consecutiveFailures,
        disabledReason: w.disabledReason,
        createdAt: w.createdAt,
        pending: sql<number>`(select count(*)::int from webhook_deliveries d where d.endpoint_id = webhook_endpoints.id and d.state = 'pending')`,
        failed24h: sql<number>`(select count(*)::int from webhook_deliveries d where d.endpoint_id = webhook_endpoints.id and d.state = 'failed' and d.created_at > now() - interval '24 hours')`,
        delivered24h: sql<number>`(select count(*)::int from webhook_deliveries d where d.endpoint_id = webhook_endpoints.id and d.state = 'delivered' and d.created_at > now() - interval '24 hours')`,
      })
      .from(w)
      .where(
        and(
          q.status ? eq(w.status, q.status) : undefined,
          org ? eq(w.organizationId, org) : undefined,
          q.q ? ilike(w.url, like(q.q)) : undefined,
        ),
      )
      .orderBy(desc(w.consecutiveFailures), desc(w.createdAt))
      .limit(limit)
      .offset(offset);
    return { data, limit, offset };
  }

  @Post(':id/enable')
  @HttpCode(200)
  @PlatformAdmin()
  async enable(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [w] = await tx
        .update(schema.webhookEndpoints)
        .set({ status: 'active', consecutiveFailures: 0, disabledReason: null })
        .where(eq(schema.webhookEndpoints.id, id))
        .returning({ orgId: schema.webhookEndpoints.organizationId });
      if (!w) throw new NotFoundException();
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: w.orgId,
        action: 'webhook.enabled',
        targetType: 'webhook_endpoint',
        targetId: id,
      });
      return { data: { id, status: 'active' } };
    });
  }
}
