import { assertCanSend } from './billing/quota.js';
import { createHash } from 'node:crypto';
import { renderTemplate, TemplateError, variablesSchema } from '@ddotmail/shared';
import { and, eq, isNull, schema, sql, uuidv7, withTenant, type Db, type Tx } from '@ddotmail/db';
import { fanOutEvents } from './events.js';
import { findSuppressed } from './suppress.js';
import { fromDomain } from './domains/records.js';
import type { SubmitEmailInput } from '@ddotmail/shared';

export type SubmitContext = {
  orgId: string;
  projectId: string;
  environmentId: string;
  apiKeyId: string | null;
  source?: 'api' | 'smtp';
  idempotencyKey?: string;
};

export type SubmitResult = {
  status: 'accepted';
  httpStatus: 202 | 200;
  replayed: boolean;
  body: {
    id: string;
    status: 'accepted';
    recipients: { id: string; address: string; type: string; state: string }[];
  };
};

export class IdempotencyConflictError extends Error {
  constructor() {
    super('Idempotency-Key was already used with a different request body');
  }
}

export class InvalidEnvironmentError extends Error {}

/** The template does not exist in this project, has no published version, or the variables do not fit. */
export class TemplateRejectedError extends Error {
  constructor(
    readonly code:
      | 'template_not_found'
      | 'template_not_published'
      | 'invalid_variables'
      | 'invalid_template'
      | 'output_too_large',
    message: string,
  ) {
    super(message);
  }
}

type Content = {
  subject: string;
  html: string | null;
  text: string | null;
  templateVersionId: string | null;
};

async function resolveContent(
  tx: Tx,
  ctx: SubmitContext,
  input: SubmitEmailInput,
): Promise<Content> {
  if (!input.template) {
    return {
      subject: input.subject!,
      html: input.html ?? null,
      text: input.text ?? null,
      templateVersionId: null,
    };
  }
  const [t] = await tx
    .select({ id: schema.templates.id, published: schema.templates.publishedVersion })
    .from(schema.templates)
    .where(
      and(
        eq(schema.templates.organizationId, ctx.orgId),
        eq(schema.templates.projectId, ctx.projectId),
        eq(schema.templates.id, input.template.id),
        isNull(schema.templates.deletedAt),
      ),
    );
  if (!t) throw new TemplateRejectedError('template_not_found', 'Template not found');
  if (t.published === null)
    throw new TemplateRejectedError('template_not_published', 'Template has no published version');
  const [v] = await tx
    .select()
    .from(schema.templateVersions)
    .where(
      and(
        eq(schema.templateVersions.organizationId, ctx.orgId),
        eq(schema.templateVersions.templateId, t.id),
        eq(schema.templateVersions.version, t.published),
      ),
    );
  if (!v) throw new TemplateRejectedError('template_not_found', 'Template version not found');
  try {
    const out = renderTemplate(
      v,
      variablesSchema.parse(v.variablesSchema),
      input.template.variables,
    );
    const subject = input.subject ?? out.subject;
    if (subject.length > 998 || /[\u0000-\u001f\u007f]/.test(subject))
      throw new TemplateError('invalid_variables', 'rendered subject is not valid');
    return { subject, html: out.html ?? null, text: out.text ?? null, templateVersionId: v.id };
  } catch (e) {
    if (e instanceof TemplateError) throw new TemplateRejectedError(e.code, e.message);
    throw e;
  }
}

/** The From domain is not a verified domain of this project. */
export class DomainNotVerifiedError extends Error {
  constructor(readonly domain: string | null) {
    super(
      domain
        ? `The sending domain ${domain} is not verified for this project`
        : 'The From address has no valid domain',
    );
  }
}

const IDEMPOTENCY_TTL_MS = 24 * 3600 * 1000;

/** Is `domain` (or a parent of it) a verified, non-deleted domain of this project? */
export async function isVerifiedSender(
  tx: Tx,
  orgId: string,
  projectId: string,
  domain: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: schema.domains.id })
    .from(schema.domains)
    .where(
      and(
        eq(schema.domains.organizationId, orgId),
        eq(schema.domains.projectId, projectId),
        eq(schema.domains.status, 'verified'),
        isNull(schema.domains.deletedAt),
        sql`(${schema.domains.name} = ${domain} or ${domain} like '%.' || ${schema.domains.name})`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** Stable hash of the request: key order does not matter, recipients are compared case-insensitively. */
export function requestHash(input: SubmitEmailInput): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === 'object' && !(v instanceof Date)
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canon(x)]),
          )
        : v instanceof Date
          ? v.toISOString()
          : v;
  return createHash('sha256')
    .update(JSON.stringify(canon(input)))
    .digest('hex');
}

/**
 * Validates nothing itself (callers pass Zod-parsed input). In ONE transaction it writes the message,
 * one recipient row per address, the queued events, the outbox event and the idempotency record.
 * Sandbox environments are completed internally and never produce an outbox event, so nothing can
 * reach a real provider.
 */
export async function submitEmail(
  db: Db,
  ctx: SubmitContext,
  input: SubmitEmailInput,
): Promise<SubmitResult> {
  const hash = requestHash(input);
  return withTenant(db, { orgId: ctx.orgId }, async (tx) => {
    const [env] = await tx
      .select({ id: schema.environments.id, sandbox: schema.environments.sandbox })
      .from(schema.environments)
      .where(
        and(
          eq(schema.environments.organizationId, ctx.orgId),
          eq(schema.environments.projectId, ctx.projectId),
          eq(schema.environments.id, ctx.environmentId),
        ),
      );
    if (!env) throw new InvalidEnvironmentError();

    const content = await resolveContent(tx, ctx, input);

    // Send gate: real environments may only send from a verified domain (or a subdomain of one) of this project.
    if (!env.sandbox) {
      const fd = fromDomain(input.from);
      if (!fd || !(await isVerifiedSender(tx, ctx.orgId, ctx.projectId, fd)))
        throw new DomainNotVerifiedError(fd);
    }

    let idemId: string | undefined;
    if (ctx.idempotencyKey) {
      idemId = uuidv7();
      // Concurrent requests with the same key serialize on the unique index.
      const inserted = await tx
        .insert(schema.idempotencyKeys)
        .values({
          id: idemId,
          organizationId: ctx.orgId,
          projectId: ctx.projectId,
          key: ctx.idempotencyKey,
          requestHash: hash,
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        })
        .onConflictDoNothing()
        .returning({ id: schema.idempotencyKeys.id });
      if (inserted.length === 0) {
        const [prev] = await tx
          .select()
          .from(schema.idempotencyKeys)
          .where(
            and(
              eq(schema.idempotencyKeys.projectId, ctx.projectId),
              eq(schema.idempotencyKeys.key, ctx.idempotencyKey),
            ),
          );
        if (prev && prev.expiresAt.getTime() > Date.now()) {
          if (prev.requestHash !== hash) throw new IdempotencyConflictError();
          return {
            status: 'accepted' as const,
            httpStatus: 200 as const,
            replayed: true,
            body: prev.responseBody as SubmitResult['body'],
          };
        }
        // Expired record: replace it.
        await tx.delete(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.id, prev!.id));
        await tx.insert(schema.idempotencyKeys).values({
          id: idemId,
          organizationId: ctx.orgId,
          projectId: ctx.projectId,
          key: ctx.idempotencyKey,
          requestHash: hash,
          expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
        });
      }
    }

    // Plan allowance, daily and warm-up caps, suspension. Sandbox sends are free and never reach a provider.
    if (!env.sandbox)
      await assertCanSend(
        tx,
        ctx.orgId,
        input.to.length + input.cc.length + input.bcc.length,
        new Date(),
      );

    const messageId = uuidv7();
    await tx.insert(schema.emailMessages).values({
      id: messageId,
      organizationId: ctx.orgId,
      projectId: ctx.projectId,
      environmentId: ctx.environmentId,
      source: ctx.source ?? 'api',
      stream: input.stream,
      fromAddress: input.from,
      replyTo: input.reply_to ?? null,
      subject: content.subject,
      html: content.html,
      text: content.text,
      templateVersionId: content.templateVersionId,
      headers: input.headers,
      tags: input.tags,
      apiKeyId: ctx.apiKeyId,
      scheduledAt: input.scheduled_at ?? null,
      status: env.sandbox ? 'completed' : 'accepted',
    });

    const rows = [
      ...input.to.map((a) => ({ type: 'to', address: a })),
      ...input.cc.map((a) => ({ type: 'cc', address: a })),
      ...input.bcc.map((a) => ({ type: 'bcc', address: a })),
    ].map((r) => ({ ...r, id: uuidv7() }));
    const hits = env.sandbox
      ? new Map<string, string>()
      : await findSuppressed(
          tx,
          ctx.orgId,
          ctx.projectId,
          input.stream,
          rows.map((r) => r.address),
        );
    const stateOf = (address: string) =>
      env.sandbox ? 'delivered' : hits.has(address.toLowerCase()) ? 'suppressed' : 'queued';
    const live = rows.filter((r) => stateOf(r.address) === 'queued');
    await tx.insert(schema.emailRecipients).values(
      rows.map((r) => ({
        id: r.id,
        organizationId: ctx.orgId,
        messageId,
        type: r.type,
        address: r.address,
        state: stateOf(r.address),
        nextAttemptAt: stateOf(r.address) === 'queued' ? (input.scheduled_at ?? new Date()) : null,
      })),
    );

    const types = (r: { address: string }) =>
      env.sandbox
        ? (['queued', 'sent', 'delivered'] as const)
        : stateOf(r.address) === 'suppressed'
          ? (['queued', 'suppressed'] as const)
          : (['queued'] as const);
    const events = rows.flatMap((r) =>
      types(r).map((type) => ({
        organizationId: ctx.orgId,
        projectId: ctx.projectId,
        environmentId: ctx.environmentId,
        messageId,
        recipientId: r.id,
        type,
        source: 'internal',
        payload: env.sandbox
          ? { sandbox: true }
          : type === 'suppressed'
            ? { reason: hits.get(r.address.toLowerCase()) }
            : {},
        dedupeKey: `${type}:${r.id}`,
      })),
    );
    const inserted = await tx.insert(schema.emailEvents).values(events).returning({
      id: schema.emailEvents.id,
      recipientId: schema.emailEvents.recipientId,
      type: schema.emailEvents.type,
      occurredAt: schema.emailEvents.occurredAt,
      payload: schema.emailEvents.payload,
    });
    const addr = new Map(rows.map((r) => [r.id, r.address]));
    await fanOutEvents(
      tx,
      inserted.map((e) => ({
        eventId: e.id,
        type: e.type,
        occurredAt: e.occurredAt,
        meta: {
          organizationId: ctx.orgId,
          projectId: ctx.projectId,
          environmentId: ctx.environmentId,
          messageId,
          recipientId: e.recipientId,
          address: addr.get(e.recipientId),
        },
        payload: e.payload as Record<string, unknown>,
      })),
    );

    if (!env.sandbox && live.length === 0) {
      await tx
        .update(schema.emailMessages)
        .set({ status: 'completed' })
        .where(eq(schema.emailMessages.id, messageId));
    }
    if (!env.sandbox && live.length > 0) {
      await tx.insert(schema.outboxEvents).values({
        organizationId: ctx.orgId,
        aggregateType: 'email_message',
        aggregateId: messageId,
        topic: 'email.submitted',
        payload: { messageId, recipientCount: live.length },
        availableAt: input.scheduled_at ?? new Date(),
      });
    }

    const body: SubmitResult['body'] = {
      id: messageId,
      status: 'accepted',
      recipients: rows.map((r) => ({
        id: r.id,
        address: r.address,
        type: r.type,
        state: stateOf(r.address),
      })),
    };
    if (idemId) {
      await tx
        .update(schema.idempotencyKeys)
        .set({ responseStatus: 202, responseBody: body, messageId })
        .where(eq(schema.idempotencyKeys.id, idemId));
    }
    return { status: 'accepted' as const, httpStatus: 202 as const, replayed: false, body };
  });
}

export type { Tx };
