import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
  ConflictException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  schema,
  sql,
  withTenant,
  type Db,
  type Tx,
} from '@ddotmail/db';
import {
  renderTemplate,
  TemplateError,
  validateTemplateSource,
  variablesSchema,
  type VariableValues,
  type VariablesSchema,
} from '@ddotmail/shared';
import { DB } from '../auth/tokens.js';
import { writeAudit, type AuditActor } from '../audit/audit.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEMPLATES_PER_PROJECT = 200;
const MAX_VERSIONS = 200;

export type VersionInput = {
  subject: string;
  html?: string;
  text?: string;
  variables?: VariablesSchema;
};

const tcols = {
  id: schema.templates.id,
  name: schema.templates.name,
  projectId: schema.templates.projectId,
  publishedVersion: schema.templates.publishedVersion,
  createdAt: schema.templates.createdAt,
};
const vcols = {
  version: schema.templateVersions.version,
  subject: schema.templateVersions.subject,
  variables: schema.templateVersions.variablesSchema,
  createdAt: schema.templateVersions.createdAt,
};

@Injectable()
export class TemplatesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async assertProject(tx: Tx, orgId: string, projectId: string) {
    if (!UUID.test(projectId)) throw new NotFoundException();
    const [p] = await tx
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(and(eq(schema.projects.organizationId, orgId), eq(schema.projects.id, projectId)));
    if (!p) throw new NotFoundException();
  }

  private async load(tx: Tx, orgId: string, projectId: string, id: string) {
    if (!UUID.test(id)) throw new NotFoundException();
    const [t] = await tx
      .select(tcols)
      .from(schema.templates)
      .where(
        and(
          eq(schema.templates.organizationId, orgId),
          eq(schema.templates.projectId, projectId),
          eq(schema.templates.id, id),
          isNull(schema.templates.deletedAt),
        ),
      );
    if (!t) throw new NotFoundException();
    return t;
  }

  private check(v: VersionInput): VariablesSchema {
    try {
      const schemaParsed = variablesSchema.parse(v.variables ?? {});
      validateTemplateSource({ subject: v.subject, html: v.html, text: v.text }, schemaParsed);
      return schemaParsed;
    } catch (e) {
      if (e instanceof TemplateError)
        throw new UnprocessableEntityException({ error: e.code, message: e.message });
      throw e;
    }
  }

  list(orgId: string, projectId: string, userId?: string) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      return {
        data: await tx
          .select(tcols)
          .from(schema.templates)
          .where(
            and(
              eq(schema.templates.organizationId, orgId),
              eq(schema.templates.projectId, projectId),
              isNull(schema.templates.deletedAt),
            ),
          )
          .orderBy(asc(schema.templates.name)),
      };
    });
  }

  get(orgId: string, projectId: string, id: string, userId?: string) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      const t = await this.load(tx, orgId, projectId, id);
      const versions = await tx
        .select(vcols)
        .from(schema.templateVersions)
        .where(eq(schema.templateVersions.templateId, t.id))
        .orderBy(desc(schema.templateVersions.version));
      return { data: { ...t, versions } };
    });
  }

  /** Full source of one version (for the editor). */
  getVersion(orgId: string, projectId: string, id: string, version: number, userId?: string) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      const t = await this.load(tx, orgId, projectId, id);
      return { data: await this.version(tx, orgId, t.id, version) };
    });
  }

  private async version(tx: Tx, orgId: string, templateId: string, n: number) {
    const [v] = await tx
      .select()
      .from(schema.templateVersions)
      .where(
        and(
          eq(schema.templateVersions.organizationId, orgId),
          eq(schema.templateVersions.templateId, templateId),
          eq(schema.templateVersions.version, n),
        ),
      );
    if (!v) throw new NotFoundException();
    return {
      version: v.version,
      subject: v.subject,
      html: v.html,
      text: v.text,
      variables: v.variablesSchema,
      createdAt: v.createdAt,
    };
  }

  async create(orgId: string, projectId: string, name: string, v: VersionInput, actor: AuditActor) {
    const vs = this.check(v);
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const existing = await tx
          .select({ id: schema.templates.id })
          .from(schema.templates)
          .where(
            and(
              eq(schema.templates.organizationId, orgId),
              eq(schema.templates.projectId, projectId),
              isNull(schema.templates.deletedAt),
            ),
          );
        if (existing.length >= MAX_TEMPLATES_PER_PROJECT)
          throw new UnprocessableEntityException({
            error: 'too_many_templates',
            message: 'Template limit reached',
          });
        const ins = await tx
          .insert(schema.templates)
          .values({ organizationId: orgId, projectId, name })
          .onConflictDoNothing()
          .returning(tcols);
        const t = ins[0];
        if (!t)
          throw new ConflictException({
            error: 'template_exists',
            message: 'A template with this name exists',
          });
        await tx.insert(schema.templateVersions).values({
          organizationId: orgId,
          templateId: t.id,
          version: 1,
          subject: v.subject,
          html: v.html ?? null,
          text: v.text ?? null,
          variablesSchema: vs,
          createdBy: actor.type === 'user' ? actor.userId : null,
        });
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'template.created',
          targetType: 'template',
          targetId: t.id,
          metadata: { name },
        });
        return { data: { ...t, versions: [{ version: 1 }] } };
      },
    );
  }

  async addVersion(
    orgId: string,
    projectId: string,
    id: string,
    v: VersionInput,
    actor: AuditActor,
  ) {
    const vs = this.check(v);
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const t = await this.load(tx, orgId, projectId, id);
        // Lock the template row so concurrent edits get distinct version numbers.
        await tx.execute(sql`select 1 from templates where id = ${t.id} for update`);
        const [last] = await tx
          .select({ n: schema.templateVersions.version })
          .from(schema.templateVersions)
          .where(eq(schema.templateVersions.templateId, t.id))
          .orderBy(desc(schema.templateVersions.version))
          .limit(1);
        const n = (last?.n ?? 0) + 1;
        if (n > MAX_VERSIONS)
          throw new UnprocessableEntityException({
            error: 'too_many_versions',
            message: 'Version limit reached',
          });
        await tx.insert(schema.templateVersions).values({
          organizationId: orgId,
          templateId: t.id,
          version: n,
          subject: v.subject,
          html: v.html ?? null,
          text: v.text ?? null,
          variablesSchema: vs,
          createdBy: actor.type === 'user' ? actor.userId : null,
        });
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'template.version_created',
          targetType: 'template',
          targetId: t.id,
          metadata: { version: n },
        });
        return { data: { id: t.id, version: n } };
      },
    );
  }

  publish(orgId: string, projectId: string, id: string, version: number, actor: AuditActor) {
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const t = await this.load(tx, orgId, projectId, id);
        await this.version(tx, orgId, t.id, version);
        await tx
          .update(schema.templates)
          .set({ publishedVersion: version })
          .where(eq(schema.templates.id, t.id));
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'template.published',
          targetType: 'template',
          targetId: t.id,
          metadata: { version },
        });
        return { data: { id: t.id, publishedVersion: version } };
      },
    );
  }

  /** Renders a version with sample variables; nothing is sent or stored. */
  render(
    orgId: string,
    projectId: string,
    id: string,
    version: number,
    vars: VariableValues,
    userId?: string,
  ) {
    return withTenant(this.db, { orgId, userId }, async (tx) => {
      await this.assertProject(tx, orgId, projectId);
      const t = await this.load(tx, orgId, projectId, id);
      const v = await this.version(tx, orgId, t.id, version);
      try {
        return { data: renderTemplate(v, variablesSchema.parse(v.variables), vars) };
      } catch (e) {
        if (e instanceof TemplateError)
          throw new UnprocessableEntityException({ error: e.code, message: e.message });
        throw e;
      }
    });
  }

  remove(orgId: string, projectId: string, id: string, actor: AuditActor) {
    return withTenant(
      this.db,
      { orgId, userId: actor.type === 'user' ? actor.userId : undefined },
      async (tx) => {
        await this.assertProject(tx, orgId, projectId);
        const t = await this.load(tx, orgId, projectId, id);
        await tx
          .update(schema.templates)
          .set({ deletedAt: new Date() })
          .where(eq(schema.templates.id, t.id));
        await writeAudit(tx, {
          orgId,
          actor,
          action: 'template.deleted',
          targetType: 'template',
          targetId: t.id,
          metadata: { name: t.name },
        });
        return { data: { id: t.id } };
      },
    );
  }
}
