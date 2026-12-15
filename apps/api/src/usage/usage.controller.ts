import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, schema, sql, withTenant, type Db } from '@ddotmail/db';
import {
  ApiKeyAccess,
  CurrentOrgUser,
  CurrentPrincipal,
  RequirePermission,
  type OrgUser,
  type Principal,
} from '../access/access.js';
import { DB } from '../auth/tokens.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS = {
  day: schema.usageRecords.period,
  metric: schema.usageRecords.metric,
  stream: schema.usageRecords.stream,
} as const;
type Group = keyof typeof GROUPS;
type Q = { from?: string; to?: string; group_by?: string };

function parse(q: Q) {
  const to = q.to ?? new Date().toISOString().slice(0, 10);
  const from = q.from ?? new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (
    !DAY.test(from) ||
    !DAY.test(to) ||
    Number.isNaN(Date.parse(from)) ||
    Number.isNaN(Date.parse(to))
  )
    throw new BadRequestException('from and to must be YYYY-MM-DD');
  if (from > to) throw new BadRequestException('from must not be after to');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 366)
    throw new BadRequestException('range is limited to 366 days');
  const group = (q.group_by ?? 'metric') as Group;
  if (!Object.prototype.hasOwnProperty.call(GROUPS, group))
    throw new BadRequestException('group_by must be day, metric or stream');
  return { from, to, group };
}

async function query(
  db: Db,
  orgId: string,
  projectId: string | undefined,
  p: ReturnType<typeof parse>,
) {
  const u = schema.usageRecords;
  const col = GROUPS[p.group];
  const rows = await withTenant(db, { orgId }, (tx) =>
    tx
      .select({ key: col, quantity: sql<number>`sum(${u.quantity})::bigint` })
      .from(u)
      .where(
        and(
          eq(u.organizationId, orgId),
          projectId ? eq(u.projectId, projectId) : undefined,
          sql`${u.period} between ${p.from}::date and ${p.to}::date`,
        ),
      )
      .groupBy(col)
      .orderBy(col),
  );
  return {
    from: p.from,
    to: p.to,
    group_by: p.group,
    data: rows.map((r) => ({ key: String(r.key), quantity: Number(r.quantity) })),
  };
}

@Controller('v1/orgs/:orgId/usage')
export class OrgUsageController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get()
  @RequirePermission('org:read')
  get(@CurrentOrgUser() u: OrgUser, @Query() q: Q) {
    return query(this.db, u.orgId, undefined, parse(q));
  }
}

/** Machine API: usage of the key's project. */
@Controller('v1/usage')
export class ApiUsageController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get()
  @ApiKeyAccess('emails:read')
  get(@CurrentPrincipal() p: Principal, @Query() q: Q) {
    if (p.type !== 'api_key') throw new UnauthorizedException();
    return query(this.db, p.orgId, p.projectId, parse(q));
  }
}
