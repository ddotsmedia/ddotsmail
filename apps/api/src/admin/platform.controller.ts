import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { and, asc, desc, eq, lt, schema, sql } from '@ddotmail/db';
import { ABUSE_WINDOW_DAYS, MIN_SAMPLE, THRESHOLDS, WARMUP_STEPS } from '@ddotmail/engine';
import { CurrentAdmin, PlatformAdmin, Public, type AdminUser } from '../access/access.js';
import { ZodPipe } from '../access/zod.pipe.js';
import { ADMIN_OPTS } from '../auth/tokens.js';
import type { AdminOpts } from './admin-opts.js';
import { adminAudit, adminDb, optUuid, page, uuid404 } from './common.js';
import { computeServiceHealth } from './service-health.js';
import { getSetting, isSignupOpen, putSetting, type Announcement } from './settings.js';

const settingsBody = z
  .object({
    signup_open: z.boolean().optional(),
    announcement: z
      .object({ text: z.string().trim().min(1).max(500), level: z.enum(['info', 'warning']) })
      .nullable()
      .optional(),
  })
  .strict();

const planCreateBody = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
    name: z.string().trim().min(1).max(80),
    monthly_price_minor: z.number().int().min(0).max(1e9),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .default('USD'),
    included_emails: z.number().int().min(0).max(1e10),
    daily_emails: z.number().int().min(1).max(1e9).nullable().default(null),
    active: z.boolean().default(true),
  })
  .strict();

const planUpdateBody = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    monthly_price_minor: z.number().int().min(0).max(1e9).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    included_emails: z.number().int().min(0).max(1e10).optional(),
    daily_emails: z.number().int().min(1).max(1e9).nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict();

const count = async (db: ReturnType<typeof adminDb>, q: ReturnType<typeof sql>) =>
  Number(((await db.execute<{ n: number }>(q)).rows[0]?.n as number | undefined) ?? 0);

@Controller('v1/admin')
export class AdminPlatformController {
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}
  private get db() {
    return adminDb(this.opts);
  }

  /** Lets the dashboard check admin access (non-admins get 404 from the guard). */
  @Get('me')
  @PlatformAdmin()
  async me(@CurrentAdmin() a: AdminUser) {
    const [u] = await this.db
      .select({ email: schema.users.email, name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, a.userId));
    return { data: { id: a.userId, ...u } };
  }

  /** Headline numbers for the overview page. */
  @Get('stats')
  @PlatformAdmin()
  async stats() {
    const db = this.db;
    const [users, orgs, suspended, domains, flags, today, week, bounced, complained, keys] =
      await Promise.all([
        count(db, sql`select count(*)::int n from users`),
        count(db, sql`select count(*)::int n from organizations where deleted_at is null`),
        count(db, sql`select count(*)::int n from organizations where status = 'suspended'`),
        count(
          db,
          sql`select count(*)::int n from domains where status = 'verified' and deleted_at is null`,
        ),
        count(db, sql`select count(*)::int n from abuse_flags where state = 'open'`),
        count(
          db,
          sql`select count(*)::int n from email_recipients where created_at >= date_trunc('day', now())`,
        ),
        count(
          db,
          sql`select count(*)::int n from email_recipients where created_at >= now() - interval '7 days'`,
        ),
        count(
          db,
          sql`select count(*)::int n from email_events where type = 'bounced' and occurred_at >= now() - interval '7 days'`,
        ),
        count(
          db,
          sql`select count(*)::int n from email_events where type = 'complained' and occurred_at >= now() - interval '7 days'`,
        ),
        count(db, sql`select count(*)::int n from api_keys where revoked_at is null`),
      ]);
    const daily = await db.execute<{ day: string; n: number }>(sql`
      select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(c.n, 0)::int as n
      from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d(day)
      left join (select date_trunc('day', created_at) as day, count(*) as n from email_recipients
                 where created_at >= date_trunc('day', now()) - interval '13 days' group by 1) c on c.day = d.day
      order by d.day`);
    const signups = await count(
      db,
      sql`select count(*)::int n from users where created_at >= now() - interval '7 days'`,
    );
    return {
      data: {
        users,
        signups7d: signups,
        organizations: orgs,
        suspendedOrganizations: suspended,
        verifiedDomains: domains,
        activeApiKeys: keys,
        openAbuseFlags: flags,
        recipientsToday: today,
        recipients7d: week,
        bounced7d: bounced,
        complained7d: complained,
        daily: daily.rows,
      },
    };
  }

  /** Sending pipeline health from the database, plus BullMQ counts when Redis is reachable. */
  @Get('queue')
  @PlatformAdmin()
  async queue() {
    const db = this.db;
    const states = await db.execute<{ state: string; n: number }>(sql`
      select state, count(*)::int n from email_recipients
      where created_at >= now() - interval '24 hours' group by state order by state`);
    const outbox = await db.execute<{
      pending: number;
      oldest: string | null;
      failing: number;
    }>(sql`
      select count(*)::int pending, min(available_at) oldest,
             count(*) filter (where attempts > 0)::int failing
      from outbox_events where dispatched_at is null`);
    const stuck = await count(
      db,
      sql`select count(*)::int n from email_recipients where state = 'sending' and claimed_at < now() - interval '15 minutes'`,
    );
    const due = await count(
      db,
      sql`select count(*)::int n from email_recipients where state in ('queued','deferred') and (next_attempt_at is null or next_attempt_at <= now())`,
    );
    const providers = await db.execute<{ provider: string; outcome: string | null; n: number }>(sql`
      select provider, outcome, count(*)::int n from provider_attempts
      where started_at >= now() - interval '1 hour' group by provider, outcome order by provider, outcome`);
    const webhooks = await db.execute<{ state: string; n: number }>(sql`
      select state, count(*)::int n from webhook_deliveries
      where created_at >= now() - interval '24 hours' group by state`);
    let bullmq: Record<string, number> | { error: string } | null = null;
    if (this.opts.queueCounts) {
      try {
        bullmq = await withTimeout(this.opts.queueCounts(), 2000);
      } catch (e) {
        bullmq = { error: (e as Error).message };
      }
    }
    return {
      data: {
        recipients24h: states.rows,
        outbox: outbox.rows[0] ?? { pending: 0, oldest: null, failing: 0 },
        stuckSending: stuck,
        dueNow: due,
        providerAttempts1h: providers.rows,
        webhookDeliveries24h: webhooks.rows,
        bullmq,
      },
    };
  }

  @Get('settings')
  @PlatformAdmin()
  async settings() {
    return {
      data: {
        signup: { envEnabled: this.opts.signupEnv, open: await isSignupOpen(this.db) },
        announcement: (await getSetting<Announcement>(this.db, 'announcement')) ?? null,
        providers: this.opts.providers,
        admin: { require2fa: this.opts.require2fa, bootstrapEmails: this.opts.emails.length },
        warmup: WARMUP_STEPS.map((s) => ({
          fromDay: s.fromDay,
          dailyCap: Number.isFinite(s.dailyCap) ? s.dailyCap : null,
        })),
        abuse: { windowDays: ABUSE_WINDOW_DAYS, minSample: MIN_SAMPLE, thresholds: THRESHOLDS },
      },
    };
  }

  @Patch('settings')
  @PlatformAdmin()
  async updateSettings(
    @CurrentAdmin() a: AdminUser,
    @Body(new ZodPipe(settingsBody)) b: z.infer<typeof settingsBody>,
  ) {
    return this.db.transaction(async (tx) => {
      if (b.signup_open !== undefined) {
        await putSetting(tx, 'signup_open', b.signup_open, a.userId);
        await adminAudit(tx, {
          adminId: a.userId,
          action: b.signup_open ? 'settings.signup_opened' : 'settings.signup_closed',
          targetType: 'setting',
          targetId: 'signup_open',
        });
      }
      if (b.announcement !== undefined) {
        await putSetting(tx, 'announcement', b.announcement, a.userId);
        await adminAudit(tx, {
          adminId: a.userId,
          action: 'settings.announcement_changed',
          targetType: 'setting',
          targetId: 'announcement',
          metadata: { announcement: b.announcement },
        });
      }
      return { data: { ok: true } };
    });
  }

  @Get('plans')
  @PlatformAdmin()
  async plans() {
    const p = schema.plans;
    const rows = await this.db
      .select({
        id: p.id,
        code: p.code,
        name: p.name,
        monthlyPriceMinor: p.monthlyPriceMinor,
        currency: p.currency,
        includedEmails: p.includedEmails,
        limits: p.limits,
        active: p.active,
        createdAt: p.createdAt,
        subscribers: sql<number>`(select count(*)::int from subscriptions s where s.plan_id = plans.id and s.status in ('active','trialing','past_due'))`,
        overrides: sql<number>`(select count(*)::int from organizations o where o.plan_override_id = plans.id)`,
      })
      .from(p)
      .orderBy(asc(p.monthlyPriceMinor));
    return { data: rows };
  }

  @Post('plans')
  @PlatformAdmin()
  async createPlan(
    @CurrentAdmin() a: AdminUser,
    @Body(new ZodPipe(planCreateBody)) b: z.infer<typeof planCreateBody>,
  ) {
    return this.db.transaction(async (tx) => {
      const [exists] = await tx
        .select({ id: schema.plans.id })
        .from(schema.plans)
        .where(eq(schema.plans.code, b.code));
      if (exists) throw new ConflictException('A plan with this code exists');
      const [row] = await tx
        .insert(schema.plans)
        .values({
          code: b.code,
          name: b.name,
          monthlyPriceMinor: b.monthly_price_minor,
          currency: b.currency,
          includedEmails: b.included_emails,
          limits: b.daily_emails === null ? {} : { daily_emails: b.daily_emails },
          active: b.active,
        })
        .returning();
      await adminAudit(tx, {
        adminId: a.userId,
        action: 'plan.created',
        targetType: 'plan',
        targetId: row!.id,
        metadata: { ...b },
      });
      return { data: row };
    });
  }

  @Patch('plans/:id')
  @PlatformAdmin()
  async updatePlan(
    @CurrentAdmin() a: AdminUser,
    @Param('id') idRaw: string,
    @Body(new ZodPipe(planUpdateBody)) b: z.infer<typeof planUpdateBody>,
  ) {
    const id = uuid404(idRaw);
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.plans).where(eq(schema.plans.id, id));
      if (!before) throw new NotFoundException();
      if (before.code === 'free' && b.active === false)
        throw new BadRequestException('The free plan cannot be deactivated');
      const set: Partial<typeof schema.plans.$inferInsert> = {};
      if (b.name !== undefined) set.name = b.name;
      if (b.monthly_price_minor !== undefined) set.monthlyPriceMinor = b.monthly_price_minor;
      if (b.currency !== undefined) set.currency = b.currency;
      if (b.included_emails !== undefined) set.includedEmails = b.included_emails;
      if (b.active !== undefined) set.active = b.active;
      if (b.daily_emails !== undefined)
        set.limits =
          b.daily_emails === null
            ? { ...before.limits, daily_emails: undefined }
            : { ...before.limits, daily_emails: b.daily_emails };
      if (set.limits) set.limits = JSON.parse(JSON.stringify(set.limits)) as typeof before.limits;
      if (!Object.keys(set).length) throw new BadRequestException('Nothing to change');
      const [row] = await tx
        .update(schema.plans)
        .set(set)
        .where(eq(schema.plans.id, id))
        .returning();
      await adminAudit(tx, {
        adminId: a.userId,
        action: 'plan.updated',
        targetType: 'plan',
        targetId: id,
        metadata: {
          before: {
            name: before.name,
            monthlyPriceMinor: before.monthlyPriceMinor,
            includedEmails: before.includedEmails,
            limits: before.limits,
            active: before.active,
          },
          change: b,
        },
      });
      return { data: row };
    });
  }

  /** Platform-wide audit trail (newest first, cursor = seq). */
  @Get('audit-log')
  @PlatformAdmin()
  async audit(
    @Query()
    q: {
      org?: string;
      actor_type?: string;
      action?: string;
      before?: string;
      limit?: string;
    },
  ) {
    const l = schema.auditLogs;
    const { limit } = page(q);
    const org = optUuid(q.org, 'org');
    const before = q.before ? Number.parseInt(q.before, 10) : undefined;
    if (q.before && !Number.isFinite(before)) throw new BadRequestException('invalid before');
    const rows = await this.db
      .select({
        seq: l.seq,
        orgId: l.organizationId,
        orgName: sql<
          string | null
        >`(select o2.name from organizations o2 where o2.id = audit_logs.organization_id)`,
        actorType: l.actorType,
        actorUserId: l.actorUserId,
        actorEmail: sql<
          string | null
        >`(select u2.email from users u2 where u2.id = audit_logs.actor_user_id)`,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        metadata: l.metadata,
        ip: l.ip,
        createdAt: l.createdAt,
      })
      .from(l)
      .where(
        and(
          org ? eq(l.organizationId, org) : undefined,
          q.actor_type ? eq(l.actorType, q.actor_type) : undefined,
          q.action ? sql`${l.action} like ${q.action.replace(/[\\%_]/g, '\\$&') + '%'}` : undefined,
          before !== undefined ? lt(l.seq, before) : undefined,
        ),
      )
      .orderBy(desc(l.seq))
      .limit(limit);
    return {
      data: rows,
      next: rows.length === limit ? String(rows[rows.length - 1]!.seq) : null,
    };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timed out')), ms).unref()),
  ]);
}

/** Public: the current announcement banner and the active plan catalogue. */
@Controller('v1/platform')
export class PublicPlatformController {
  private healthCache?: { at: number; data: Awaited<ReturnType<typeof computeServiceHealth>> };
  constructor(@Inject(ADMIN_OPTS) private readonly opts: AdminOpts) {}

  /** Whether account emails can be delivered (a sending provider is configured). */
  @Get('status')
  @Public()
  status() {
    return {
      data: {
        emailDelivery: this.opts.providers.some((p) => p.configured),
        socialProviders: this.opts.socialProviders ?? [],
      },
    };
  }

  /** Coarse delivery-side health for the public status page: states only, no tenant data. */
  @Get('health')
  @Public()
  async health() {
    if (!this.opts.db) return { data: [] };
    // Short cache: this is public and unauthenticated, so page views must not multiply DB queries.
    const now = Date.now();
    if (!this.healthCache || now - this.healthCache.at > 5000)
      this.healthCache = { at: now, data: await computeServiceHealth(this.opts.db) };
    return { data: this.healthCache.data };
  }

  @Get('announcement')
  @Public()
  async announcement() {
    if (!this.opts.db) return { data: null };
    return { data: (await getSetting<Announcement>(this.opts.db, 'announcement')) ?? null };
  }

  @Get('plans')
  @Public()
  async plans() {
    if (!this.opts.db) return { data: [] };
    const p = schema.plans;
    const rows = await this.opts.db
      .select({
        code: p.code,
        name: p.name,
        monthlyPriceMinor: p.monthlyPriceMinor,
        currency: p.currency,
        includedEmails: p.includedEmails,
        limits: p.limits,
      })
      .from(p)
      .where(eq(p.active, true))
      .orderBy(asc(p.monthlyPriceMinor));
    return { data: rows };
  }
}
