import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { and, desc, eq, ilike, isNull, or, schema, sql } from '@ddotmail/db';
import { countRecipientsSince, getEntitlements } from '@ddotmail/engine';
import { CurrentAdmin, PlatformAdmin, type AdminUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { ADMIN_OPTS } from '../auth/tokens.js';
import type { AdminOpts } from './admin-opts.js';
import { adminAudit, adminDb, like, page, uuid404 } from './common.js';

const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) });
const confirmBody = z.object({ confirm: z.string().min(1).max(320) });
const grantBody = z.object({ grant: z.boolean() });
const limitsBody = z
  .object({
    warmup_exempt: z.boolean().optional(),
    /** Plan code to force, or null to follow the subscription / free plan. */
    plan_code: z.string().min(1).max(40).nullable().optional(),
    monthly_emails: z.union([z.number().int().min(0).max(1e9), z.literal('plan')]).optional(),
    daily_emails: z
      .union([z.number().int().min(0).max(1e8), z.literal('plan'), z.literal('unlimited')])
      .optional(),
  })
  .strict();

const u = schema.users;
const o = schema.organizations;
const m = schema.memberships;

@Controller('v1/admin/users')
export class AdminUsersController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  @Get()
  @PlatformAdmin()
  async list(@Query() q: { q?: string; status?: string; limit?: string; offset?: string }) {
    const { limit, offset } = page(q);
    const where = and(
      q.q ? or(ilike(u.email, like(q.q)), ilike(u.name, like(q.q))) : undefined,
      q.status === 'disabled' ? sql`${u.disabledAt} is not null` : undefined,
      q.status === 'admin' ? eq(u.isPlatformAdmin, true) : undefined,
    );
    const rows = await this.db
      .select({
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        twoFactorEnabled: u.twoFactorEnabled,
        isPlatformAdmin: u.isPlatformAdmin,
        disabledAt: u.disabledAt,
        disabledReason: u.disabledReason,
        createdAt: u.createdAt,
        orgCount: sql<number>`(select count(*)::int from memberships where user_id = users.id)`,
      })
      .from(u)
      .where(where)
      .orderBy(desc(u.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = (await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(u)
      .where(where)) as [{ total: number }];
    return { data: rows, total, limit, offset };
  }

  @Get(':id')
  @PlatformAdmin()
  async get(@Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    const [user] = await this.db
      .select({
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        twoFactorEnabled: u.twoFactorEnabled,
        isPlatformAdmin: u.isPlatformAdmin,
        disabledAt: u.disabledAt,
        disabledReason: u.disabledReason,
        createdAt: u.createdAt,
      })
      .from(u)
      .where(eq(u.id, id));
    if (!user) throw new NotFoundException();
    const memberships = await this.db
      .select({ orgId: o.id, name: o.name, slug: o.slug, status: o.status, role: m.role })
      .from(m)
      .innerJoin(o, eq(o.id, m.organizationId))
      .where(eq(m.userId, id))
      .orderBy(o.name);
    const [{ sessions }] = (await this.db
      .select({ sessions: sql<number>`count(*)::int` })
      .from(schema.authSessions)
      .where(
        and(eq(schema.authSessions.userId, id), sql`${schema.authSessions.expiresAt} > now()`),
      )) as [{ sessions: number }];
    return { data: { ...user, memberships, activeSessions: sessions } };
  }

  @Post(':id/disable')
  @HttpCode(200)
  @PlatformAdmin()
  async disable(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(reasonBody)) b: z.infer<typeof reasonBody>,
  ) {
    const id = uuid404(idRaw);
    if (id === a.userId) throw new BadRequestException('You cannot disable your own account');
    return this.db.transaction(async (tx) => {
      const r = await tx
        .update(u)
        .set({ disabledAt: new Date(), disabledReason: b.reason })
        .where(and(eq(u.id, id), isNull(u.disabledAt)))
        .returning({ id: u.id });
      if (!r.length) await this.exists(id);
      // Sign the user out everywhere.
      await tx.delete(schema.authSessions).where(eq(schema.authSessions.userId, id));
      await adminAudit(tx, {
        adminId: a.userId,
        action: 'user.disabled',
        targetType: 'user',
        targetId: id,
        metadata: { reason: b.reason },
      });
      return { data: { id, disabled: true } };
    });
  }

  @Post(':id/enable')
  @HttpCode(200)
  @PlatformAdmin()
  async enable(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    await this.exists(id);
    return this.db.transaction(async (tx) => {
      await tx.update(u).set({ disabledAt: null, disabledReason: null }).where(eq(u.id, id));
      await adminAudit(tx, {
        adminId: a.userId,
        action: 'user.enabled',
        targetType: 'user',
        targetId: id,
      });
      return { data: { id, disabled: false } };
    });
  }

  @Post(':id/platform-admin')
  @HttpCode(200)
  @PlatformAdmin()
  async setAdmin(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(grantBody)) b: z.infer<typeof grantBody>,
  ) {
    const id = uuid404(idRaw);
    // The caller is an admin and cannot demote themselves, so the last admin is never removed.
    if (id === a.userId && !b.grant)
      throw new BadRequestException('You cannot remove your own admin access');
    await this.exists(id);
    return this.db.transaction(async (tx) => {
      await tx.update(u).set({ isPlatformAdmin: b.grant }).where(eq(u.id, id));
      await adminAudit(tx, {
        adminId: a.userId,
        action: b.grant ? 'user.platform_admin_granted' : 'user.platform_admin_revoked',
        targetType: 'user',
        targetId: id,
      });
      return { data: { id, isPlatformAdmin: b.grant } };
    });
  }

  /**
   * Marks the user's email as verified without the email link, for addresses that cannot receive
   * mail yet. The reason is kept in the audit log.
   */
  @Post(':id/verify-email')
  @HttpCode(200)
  @PlatformAdmin()
  async verifyEmail(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(reasonBody)) b: z.infer<typeof reasonBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .select({ email: u.email, emailVerified: u.emailVerified })
        .from(u)
        .where(eq(u.id, id));
      if (!user) throw new NotFoundException();
      if (!user.emailVerified) {
        await tx.update(u).set({ emailVerified: true }).where(eq(u.id, id));
        await adminAudit(tx, {
          adminId: a.userId,
          action: 'user.email_verified',
          targetType: 'user',
          targetId: id,
          metadata: { email: user.email, reason: b.reason },
        });
      }
      return { data: { id, emailVerified: true } };
    });
  }

  /**
   * Permanently deletes a user (sessions, accounts, memberships cascade). Requires the email typed
   * as confirmation. Refused for yourself, other platform admins and sole owners of an organization.
   */
  @Post(':id/delete')
  @HttpCode(200)
  @PlatformAdmin()
  async remove(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(confirmBody)) b: z.infer<typeof confirmBody>,
  ) {
    const id = uuid404(idRaw);
    if (id === a.userId) throw new BadRequestException('You cannot delete your own account');
    const [user] = await this.db.select().from(u).where(eq(u.id, id));
    if (!user) throw new NotFoundException();
    if (b.confirm.trim().toLowerCase() !== user.email.toLowerCase())
      throw new BadRequestException('Type the user email exactly to confirm');
    if (user.isPlatformAdmin)
      throw new ConflictException('Remove platform admin access before deleting this user');
    const sole = await this.db.execute<{ name: string }>(sql`
      select o.name from memberships mm join organizations o on o.id = mm.organization_id
      where mm.user_id = ${id} and mm.role = 'owner'
        and not exists (select 1 from memberships x where x.organization_id = mm.organization_id
                        and x.role = 'owner' and x.user_id <> ${id})`);
    if (sole.rows.length)
      throw new ConflictException(
        `This user is the only owner of: ${sole.rows.map((r) => r.name).join(', ')}. Disable the user instead, or add another owner first.`,
      );
    return this.db.transaction(async (tx) => {
      await adminAudit(tx, {
        adminId: a.userId,
        action: 'user.deleted',
        targetType: 'user',
        targetId: id,
        metadata: { email: user.email },
      });
      await tx.delete(u).where(eq(u.id, id));
      return { data: { id, deleted: true } };
    });
  }

  private async exists(id: string) {
    const [row] = await this.db.select({ id: u.id }).from(u).where(eq(u.id, id));
    if (!row) throw new NotFoundException();
  }
}

@Controller('v1/admin/orgs')
export class AdminOrgsController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  @Get()
  @PlatformAdmin()
  async list(@Query() q: { q?: string; status?: string; limit?: string; offset?: string }) {
    const { limit, offset } = page(q);
    const where = and(
      q.q
        ? or(
            ilike(o.name, like(q.q)),
            ilike(o.slug, like(q.q)),
            sql`exists (select 1 from memberships mm join users uu on uu.id = mm.user_id
                        where mm.organization_id = organizations.id and uu.email ilike ${like(q.q)})`,
          )
        : undefined,
      q.status === 'deleted'
        ? sql`${o.deletedAt} is not null`
        : q.status
          ? and(eq(o.status, q.status), isNull(o.deletedAt))
          : undefined,
    );
    const rows = await this.db
      .select({
        id: o.id,
        name: o.name,
        slug: o.slug,
        status: o.status,
        suspendedAt: o.suspendedAt,
        suspensionReason: o.suspensionReason,
        warmupExempt: o.warmupExempt,
        deletedAt: o.deletedAt,
        createdAt: o.createdAt,
        members: sql<number>`(select count(*)::int from memberships where organization_id = organizations.id)`,
        owner: sql<
          string | null
        >`(select uu.email from memberships mm join users uu on uu.id = mm.user_id where mm.organization_id = organizations.id and mm.role = 'owner' order by mm.created_at limit 1)`,
        openFlags: sql<number>`(select count(*)::int from abuse_flags where organization_id = organizations.id and state = 'open')`,
      })
      .from(o)
      .where(where)
      .orderBy(desc(o.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = (await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(o)
      .where(where)) as [{ total: number }];
    return { data: rows, total, limit, offset };
  }

  @Get(':id')
  @PlatformAdmin()
  async get(@Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    const [org] = await this.db.select().from(o).where(eq(o.id, id));
    if (!org) throw new NotFoundException();
    const now = new Date();
    const usage = await this.db.transaction(async (tx) => {
      const ent = await getEntitlements(tx, id, now);
      const dayStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      return {
        ent,
        usedPeriod: await countRecipientsSince(tx, id, ent.periodStart),
        usedToday: await countRecipientsSince(tx, id, dayStart),
      };
    });
    const members = await this.db
      .select({ userId: u.id, email: u.email, name: u.name, role: m.role })
      .from(m)
      .innerJoin(u, eq(u.id, m.userId))
      .where(eq(m.organizationId, id))
      .orderBy(u.email);
    const projects = await this.db
      .select({
        id: schema.projects.id,
        name: schema.projects.name,
        slug: schema.projects.slug,
        deletedAt: schema.projects.deletedAt,
      })
      .from(schema.projects)
      .where(eq(schema.projects.organizationId, id));
    const domains = await this.db
      .select({
        id: schema.domains.id,
        name: schema.domains.name,
        status: schema.domains.status,
        verifiedAt: schema.domains.verifiedAt,
      })
      .from(schema.domains)
      .where(and(eq(schema.domains.organizationId, id), isNull(schema.domains.deletedAt)));
    const flags = await this.db
      .select()
      .from(schema.abuseFlags)
      .where(eq(schema.abuseFlags.organizationId, id))
      .orderBy(desc(schema.abuseFlags.createdAt))
      .limit(20);
    const { ent } = usage;
    return {
      data: {
        org: {
          id: org.id,
          name: org.name,
          slug: org.slug,
          status: org.status,
          billingEmail: org.billingEmail,
          suspendedAt: org.suspendedAt,
          suspensionReason: org.suspensionReason,
          warmupExempt: org.warmupExempt,
          planOverrideId: org.planOverrideId,
          limitOverrides: org.limitOverrides,
          deletedAt: org.deletedAt,
          createdAt: org.createdAt,
        },
        plan: {
          code: ent.planCode,
          source: ent.source,
          includedEmails: ent.includedEmails,
          dailyEmails: ent.dailyEmails,
          limitsOverridden: ent.limitsOverridden,
          periodStart: ent.periodStart,
          periodEnd: ent.periodEnd,
          usedThisPeriod: usage.usedPeriod,
          usedToday: usage.usedToday,
        },
        members,
        projects,
        domains,
        flags,
      },
    };
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @PlatformAdmin()
  async suspend(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(reasonBody)) b: z.infer<typeof reasonBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const r = await tx
        .update(o)
        .set({ status: 'suspended', suspendedAt: new Date(), suspensionReason: b.reason })
        .where(and(eq(o.id, id), isNull(o.deletedAt)))
        .returning({ id: o.id });
      if (!r.length) throw new NotFoundException();
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: id,
        action: 'organization.suspended',
        targetType: 'organization',
        targetId: id,
        metadata: { reason: b.reason },
      });
      return { data: { id, status: 'suspended' } };
    });
  }

  /** Lifts a suspension and marks open abuse flags reviewed (the next evaluation re-flags if still bad). */
  @Post(':id/unsuspend')
  @HttpCode(200)
  @PlatformAdmin()
  async unsuspend(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const r = await tx
        .update(o)
        .set({ status: 'active', suspendedAt: null, suspensionReason: null })
        .where(and(eq(o.id, id), isNull(o.deletedAt)))
        .returning({ id: o.id });
      if (!r.length) throw new NotFoundException();
      await tx
        .update(schema.abuseFlags)
        .set({ state: 'reviewed', resolvedAt: new Date(), resolvedBy: a.userId })
        .where(and(eq(schema.abuseFlags.organizationId, id), eq(schema.abuseFlags.state, 'open')));
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: id,
        action: 'organization.unsuspended',
        targetType: 'organization',
        targetId: id,
      });
      return { data: { id, status: 'active' } };
    });
  }

  @Patch(':id/limits')
  @PlatformAdmin()
  async limits(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(limitsBody)) b: z.infer<typeof limitsBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [org] = await tx.select().from(o).where(eq(o.id, id)).for('update');
      if (!org) throw new NotFoundException();
      const set: Partial<typeof o.$inferInsert> = {};
      if (b.warmup_exempt !== undefined) set.warmupExempt = b.warmup_exempt;
      if (b.plan_code !== undefined) {
        if (b.plan_code === null) set.planOverrideId = null;
        else {
          const [plan] = await tx
            .select({ id: schema.plans.id })
            .from(schema.plans)
            .where(eq(schema.plans.code, b.plan_code));
          if (!plan) throw new BadRequestException(`Unknown plan ${b.plan_code}`);
          set.planOverrideId = plan.id;
        }
      }
      if (b.monthly_emails !== undefined || b.daily_emails !== undefined) {
        const next = { ...org.limitOverrides };
        if (b.monthly_emails === 'plan') delete next.monthly_emails;
        else if (b.monthly_emails !== undefined) next.monthly_emails = b.monthly_emails;
        if (b.daily_emails === 'plan') delete next.daily_emails;
        else if (b.daily_emails === 'unlimited') next.daily_emails = null;
        else if (b.daily_emails !== undefined) next.daily_emails = b.daily_emails;
        set.limitOverrides = next;
      }
      if (Object.keys(set).length === 0) throw new BadRequestException('Nothing to change');
      await tx.update(o).set(set).where(eq(o.id, id));
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: id,
        action: 'organization.limits_changed',
        targetType: 'organization',
        targetId: id,
        metadata: {
          before: {
            warmupExempt: org.warmupExempt,
            planOverrideId: org.planOverrideId,
            limitOverrides: org.limitOverrides,
          },
          change: b,
        },
      });
      return { data: { id, ...set } };
    });
  }

  /**
   * Soft delete: the organization disappears for its members, sending stops, all API keys and
   * SMTP credentials are revoked and webhooks are disabled. Data is kept. Requires the slug typed.
   */
  @Post(':id/delete')
  @HttpCode(200)
  @PlatformAdmin()
  async remove(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(confirmBody)) b: z.infer<typeof confirmBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [org] = await tx.select().from(o).where(eq(o.id, id)).for('update');
      if (!org) throw new NotFoundException();
      if (org.deletedAt) throw new ConflictException('Organization is already deleted');
      if (b.confirm.trim() !== org.slug)
        throw new BadRequestException('Type the organization slug exactly to confirm');
      const now = new Date();
      await tx
        .update(o)
        .set({
          status: 'suspended',
          deletedAt: now,
          suspendedAt: org.suspendedAt ?? now,
          suspensionReason: org.suspensionReason ?? 'Deleted by platform admin',
        })
        .where(eq(o.id, id));
      const keys = await tx
        .update(schema.apiKeys)
        .set({ revokedAt: now })
        .where(and(eq(schema.apiKeys.organizationId, id), isNull(schema.apiKeys.revokedAt)))
        .returning({ id: schema.apiKeys.id });
      const smtp = await tx
        .update(schema.smtpCredentials)
        .set({ revokedAt: now })
        .where(
          and(
            eq(schema.smtpCredentials.organizationId, id),
            isNull(schema.smtpCredentials.revokedAt),
          ),
        )
        .returning({ id: schema.smtpCredentials.id });
      await tx
        .update(schema.webhookEndpoints)
        .set({ status: 'disabled', disabledReason: 'organization deleted' })
        .where(eq(schema.webhookEndpoints.organizationId, id));
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: id,
        action: 'organization.deleted',
        targetType: 'organization',
        targetId: id,
        metadata: { slug: org.slug, revokedKeys: keys.length, revokedSmtp: smtp.length },
      });
      return { data: { id, deleted: true, revokedKeys: keys.length, revokedSmtp: smtp.length } };
    });
  }

  /** Undo a soft delete. Revoked keys and credentials stay revoked; the org comes back suspended. */
  @Post(':id/restore')
  @HttpCode(200)
  @PlatformAdmin()
  async restore(@CurrentAdmin() a: AdminUser, @Param('id') idRaw: string) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const r = await tx
        .update(o)
        .set({
          status: 'suspended',
          deletedAt: null,
          suspensionReason: 'Restored after deletion; review before reinstating',
        })
        .where(and(eq(o.id, id), sql`${o.deletedAt} is not null`))
        .returning({ id: o.id });
      if (!r.length) throw new NotFoundException();
      await adminAudit(tx, {
        adminId: a.userId,
        orgId: id,
        action: 'organization.restored',
        targetType: 'organization',
        targetId: id,
      });
      return { data: { id, status: 'suspended' } };
    });
  }
}
