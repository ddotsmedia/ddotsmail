import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, isNull, schema, sql, withTenant, type Db, type Tx } from '@ddotmail/db';
import {
  buildRecords,
  checkDomain,
  generateDkim,
  InvalidDomainError,
  normalizeDomain,
  sealSecret,
} from '@ddotmail/engine';
import { randomBytes } from 'node:crypto';
import { DB } from '../auth/tokens.js';
import { writeAudit, type AuditActor } from '../audit/audit.js';
import { DOMAIN_OPTS, type DomainOpts } from '../keys/tokens.js';

const MAX_DOMAINS_PER_PROJECT = 50;
const MIN_VERIFY_INTERVAL_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public projection: no verification token column, no key material. */
const cols = {
  id: schema.domains.id,
  name: schema.domains.name,
  projectId: schema.domains.projectId,
  status: schema.domains.status,
  failureReason: schema.domains.failureReason,
  verifiedAt: schema.domains.verifiedAt,
  lastCheckedAt: schema.domains.lastCheckedAt,
  createdAt: schema.domains.createdAt,
};
const recCols = {
  purpose: schema.domainDnsRecords.purpose,
  type: schema.domainDnsRecords.type,
  host: schema.domainDnsRecords.host,
  value: schema.domainDnsRecords.expectedValue,
  required: schema.domainDnsRecords.required,
  status: schema.domainDnsRecords.status,
  observed: schema.domainDnsRecords.observedValue,
  lastCheckedAt: schema.domainDnsRecords.lastCheckedAt,
};

@Injectable()
export class DomainsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(DOMAIN_OPTS) private readonly opts: DomainOpts,
  ) {}

  private async assertProject(tx: Tx, orgId: string, projectId: string) {
    if (!UUID.test(projectId)) throw new NotFoundException();
    const [p] = await tx
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(and(eq(schema.projects.organizationId, orgId), eq(schema.projects.id, projectId)));
    if (!p) throw new NotFoundException();
  }

  private async records(tx: Tx, domainId: string) {
    return tx
      .select(recCols)
      .from(schema.domainDnsRecords)
      .where(eq(schema.domainDnsRecords.domainId, domainId))
      .orderBy(asc(schema.domainDnsRecords.purpose));
  }

  private async load(tx: Tx, orgId: string, projectId: string, domainId: string) {
    if (!UUID.test(domainId)) throw new NotFoundException();
    const [d] = await tx
      .select(cols)
      .from(schema.domains)
      .where(
        and(
          eq(schema.domains.organizationId, orgId),
          eq(schema.domains.projectId, projectId),
          eq(schema.domains.id, domainId),
          isNull(schema.domains.deletedAt),
        ),
      );
    if (!d) throw new NotFoundException();
    return d;
  }

  list(orgId: string, projectId: string, userId?: string) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      return {
        data: await tx
          .select(cols)
          .from(schema.domains)
          .where(
            and(
              eq(schema.domains.organizationId, orgId),
              eq(schema.domains.projectId, projectId),
              isNull(schema.domains.deletedAt),
            ),
          )
          .orderBy(asc(schema.domains.name)),
      };
    });
  }

  get(orgId: string, projectId: string, domainId: string, userId?: string) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      const d = await this.load(tx, orgId, projectId, domainId);
      return { data: { ...d, records: await this.records(tx, d.id) } };
    });
  }

  async create(orgId: string, projectId: string, rawName: string, actor: AuditActor) {
    let name: string;
    try {
      name = normalizeDomain(rawName);
    } catch (e) {
      if (e instanceof InvalidDomainError)
        throw new UnprocessableEntityException({ error: 'invalid_domain', message: e.message });
      throw e;
    }
    const dkim = generateDkim();
    const token = randomBytes(24).toString('base64url');
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const count = await tx
          .select({ id: schema.domains.id })
          .from(schema.domains)
          .where(
            and(
              eq(schema.domains.organizationId, orgId),
              eq(schema.domains.projectId, projectId),
              isNull(schema.domains.deletedAt),
            ),
          );
        if (count.length >= MAX_DOMAINS_PER_PROJECT)
          throw new UnprocessableEntityException({
            error: 'too_many_domains',
            message: `At most ${MAX_DOMAINS_PER_PROJECT} domains per project`,
          });
        const ins = await tx
          .insert(schema.domains)
          .values({
            organizationId: orgId,
            projectId,
            name,
            verificationToken: token,
            dkimPublicKey: dkim.publicKey,
            dkimPrivateKeyEnc: sealSecret(dkim.privateKeyPem, this.opts.authSecret),
          })
          .onConflictDoNothing()
          .returning(cols);
        const d = ins[0];
        if (!d)
          throw new ConflictException({
            error: 'domain_exists',
            message: 'This domain is already registered in your organization',
          });
        const specs = buildRecords({
          name,
          token,
          selector: 'ddotmail',
          publicKey: dkim.publicKey,
          baseDomain: this.opts.baseDomain,
        });
        await tx.insert(schema.domainDnsRecords).values(
          specs.map((s) => ({
            organizationId: orgId,
            domainId: d.id,
            purpose: s.purpose,
            type: s.type,
            host: s.host,
            expectedValue: s.expectedValue,
            required: s.required,
          })),
        );
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'domain.created',
          targetType: 'domain',
          targetId: d.id,
          metadata: { name, projectId },
        });
        return { data: { ...d, records: await this.records(tx, d.id) } };
      },
    );
  }

  /** Runs the DNS check now (rate limited per domain) and returns the fresh state. */
  async verify(orgId: string, projectId: string, domainId: string, actor: AuditActor) {
    const userId = actor.type === 'user' ? actor.userId : undefined;
    const d = await withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      return this.load(tx, orgId, projectId, domainId);
    });
    const recent =
      d.lastCheckedAt && Date.now() - d.lastCheckedAt.getTime() < MIN_VERIFY_INTERVAL_MS;
    if (!recent) {
      const out = await checkDomain(this.db, orgId, d.id, this.opts.resolver);
      if (out?.changed) {
        await withTenant(this.db, { orgId, userId }, (tx) =>
          writeAudit(tx, {
            orgId,
            actor,
            action: `domain.${out.status}`,
            targetType: 'domain',
            targetId: d.id,
            metadata: { name: d.name },
          }),
        );
      }
    }
    return this.get(orgId, projectId, domainId, userId);
  }

  remove(orgId: string, projectId: string, domainId: string, actor: AuditActor) {
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const d = await this.load(tx, orgId, projectId, domainId);
        await tx
          .update(schema.domains)
          .set({ deletedAt: new Date(), status: sql`'failed'`, failureReason: 'deleted' })
          .where(eq(schema.domains.id, d.id));
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'domain.deleted',
          targetType: 'domain',
          targetId: d.id,
          metadata: { name: d.name },
        });
        return { data: { id: d.id, name: d.name } };
      },
    );
  }
}
