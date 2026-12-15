import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { and, asc, desc, eq, lt, or, schema, withTenant, type Db } from '@ddotmail/db';
import { DB } from '../auth/tokens.js';
import { CurrentOrgUser, RequirePermission, type OrgUser } from '../access/access.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id404 = (v: string) => {
  if (!UUID.test(v)) throw new NotFoundException();
  return v;
};

/** Dashboard message log and per-recipient timeline for one environment. */
@Controller('v1/orgs/:orgId/projects/:projectId/environments/:environmentId/messages')
export class LogsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async assertEnv(
    tx: Parameters<Parameters<typeof withTenant>[2]>[0],
    u: OrgUser,
    projectId: string,
    environmentId: string,
  ) {
    const [env] = await tx
      .select({ id: schema.environments.id })
      .from(schema.environments)
      .where(
        and(
          eq(schema.environments.organizationId, u.orgId),
          eq(schema.environments.projectId, id404(projectId)),
          eq(schema.environments.id, id404(environmentId)),
        ),
      );
    if (!env) throw new NotFoundException();
  }

  @Get()
  @RequirePermission('environment:read')
  list(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Query('limit') limitRaw?: string,
    @Query('cursor') cursor?: string,
  ) {
    const limit = Math.min(Math.max(Number.parseInt(limitRaw ?? '25', 10) || 25, 1), 100);
    let after: { at: Date; id: string } | undefined;
    if (cursor) {
      const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
      if (!at || !id || !UUID.test(id) || Number.isNaN(Date.parse(at)))
        throw new BadRequestException('invalid cursor');
      after = { at: new Date(at), id };
    }
    const m = schema.emailMessages;
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const rows = await tx
        .select({
          id: m.id,
          status: m.status,
          from: m.fromAddress,
          subject: m.subject,
          stream: m.stream,
          source: m.source,
          createdAt: m.createdAt,
        })
        .from(m)
        .where(
          and(
            eq(m.organizationId, u.orgId),
            eq(m.environmentId, environmentId),
            after
              ? or(lt(m.createdAt, after.at), and(eq(m.createdAt, after.at), lt(m.id, after.id)))
              : undefined,
          ),
        )
        .orderBy(desc(m.createdAt), desc(m.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        data: page,
        next_cursor:
          rows.length > limit && last
            ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url')
            : null,
      };
    });
  }

  /** The message, its recipients and each recipient's ordered event timeline (including provider attempts). */
  @Get(':messageId')
  @RequirePermission('environment:read')
  get(
    @CurrentOrgUser() u: OrgUser,
    @Param('projectId') projectId: string,
    @Param('environmentId') environmentId: string,
    @Param('messageId') messageId: string,
  ) {
    return withTenant(this.db, { orgId: u.orgId, userId: u.userId }, async (tx) => {
      await this.assertEnv(tx, u, projectId, environmentId);
      const [msg] = await tx
        .select()
        .from(schema.emailMessages)
        .where(
          and(
            eq(schema.emailMessages.organizationId, u.orgId),
            eq(schema.emailMessages.environmentId, environmentId),
            eq(schema.emailMessages.id, id404(messageId)),
          ),
        );
      if (!msg) throw new NotFoundException();
      const recipients = await tx
        .select({
          id: schema.emailRecipients.id,
          type: schema.emailRecipients.type,
          address: schema.emailRecipients.address,
          state: schema.emailRecipients.state,
          attemptCount: schema.emailRecipients.attemptCount,
        })
        .from(schema.emailRecipients)
        .where(
          and(
            eq(schema.emailRecipients.organizationId, u.orgId),
            eq(schema.emailRecipients.messageId, msg.id),
          ),
        )
        .orderBy(asc(schema.emailRecipients.id));
      const events = await tx
        .select({
          id: schema.emailEvents.id,
          recipientId: schema.emailEvents.recipientId,
          type: schema.emailEvents.type,
          occurredAt: schema.emailEvents.occurredAt,
          source: schema.emailEvents.source,
          provider: schema.emailEvents.provider,
          payload: schema.emailEvents.payload,
        })
        .from(schema.emailEvents)
        .where(
          and(
            eq(schema.emailEvents.organizationId, u.orgId),
            eq(schema.emailEvents.messageId, msg.id),
          ),
        )
        .orderBy(asc(schema.emailEvents.seq));
      const attempts = await tx
        .select({
          recipientId: schema.providerAttempts.recipientId,
          attemptNo: schema.providerAttempts.attemptNo,
          provider: schema.providerAttempts.provider,
          outcome: schema.providerAttempts.outcome,
          httpStatus: schema.providerAttempts.httpStatus,
          providerErrorCode: schema.providerAttempts.providerErrorCode,
          startedAt: schema.providerAttempts.startedAt,
          finishedAt: schema.providerAttempts.finishedAt,
        })
        .from(schema.providerAttempts)
        .where(
          and(
            eq(schema.providerAttempts.organizationId, u.orgId),
            eq(schema.providerAttempts.messageId, msg.id),
          ),
        )
        .orderBy(asc(schema.providerAttempts.startedAt));
      return {
        data: {
          id: msg.id,
          status: msg.status,
          stream: msg.stream,
          source: msg.source,
          from: msg.fromAddress,
          subject: msg.subject,
          createdAt: msg.createdAt,
          html: msg.html,
          text: msg.text,
          recipients: recipients.map((r) => ({
            ...r,
            timeline: events.filter((e) => e.recipientId === r.id),
            attempts: attempts.filter((a) => a.recipientId === r.id),
          })),
        },
      };
    });
  }
}
