import { and, eq, inArray, schema, sql, type Tx } from '@ddotmail/db';
import { stateAfterEvent, type EmailEventType, type RecipientState } from '@ddotmail/shared';
import { rollup } from './sender.js';

export type EventMeta = {
  organizationId: string;
  projectId: string;
  environmentId: string;
  messageId: string;
  recipientId: string;
  address?: string;
};

export type FanOutEvent = {
  eventId: string;
  type: string;
  occurredAt: Date;
  meta: EventMeta;
  payload?: Record<string, unknown>;
};

/** Customer-facing event name. */
export const webhookEventName = (type: string) => `email.${type}`;

/** Queues one delivery per active endpoint of the environment that subscribed to the event. Same transaction as the event. */
export async function fanOutEvents(tx: Tx, events: FanOutEvent[]): Promise<void> {
  if (events.length === 0) return;
  const envIds = [...new Set(events.map((e) => e.meta.environmentId))];
  const endpoints = await tx
    .select({
      id: schema.webhookEndpoints.id,
      environmentId: schema.webhookEndpoints.environmentId,
      events: schema.webhookEndpoints.events,
    })
    .from(schema.webhookEndpoints)
    .where(
      and(
        inArray(schema.webhookEndpoints.environmentId, envIds),
        eq(schema.webhookEndpoints.status, 'active'),
      ),
    );
  if (endpoints.length === 0) return;
  const rows = events.flatMap((e) => {
    const name = webhookEventName(e.type);
    return endpoints
      .filter(
        (ep) =>
          ep.environmentId === e.meta.environmentId &&
          (ep.events.includes('*') || ep.events.includes(name)),
      )
      .map((ep) => ({
        organizationId: e.meta.organizationId,
        endpointId: ep.id,
        eventId: e.eventId,
        eventType: name,
        payload: {
          id: e.eventId,
          type: name,
          created_at: e.occurredAt.toISOString(),
          data: {
            email_id: e.meta.messageId,
            recipient_id: e.meta.recipientId,
            to: e.meta.address,
            project_id: e.meta.projectId,
            environment_id: e.meta.environmentId,
            ...e.payload,
          },
        },
      }));
  });
  if (rows.length) await tx.insert(schema.webhookDeliveries).values(rows).onConflictDoNothing();
}

export type ApplyEventInput = {
  type: EmailEventType;
  source: 'internal' | 'provider';
  provider?: string;
  providerEventId?: string;
  dedupeKey: string;
  occurredAt?: Date;
  payload?: Record<string, unknown>;
};

export type ApplyEventResult =
  | { applied: true; eventId: string; from: RecipientState; to: RecipientState }
  | { applied: false; reason: 'duplicate' | 'recipient_missing' };

/** Hard bounces and complaints suppress the address for the whole organization. */
export function suppressionReasonFor(type: string, payload: Record<string, unknown>) {
  if (type === 'complained') return 'complaint';
  if (type === 'bounced' && payload.bounce_type !== 'transient') return 'hard_bounce';
  return null;
}

/**
 * The single place where an externally observed event changes state: dedupe, append the event,
 * move the recipient through the replay function, roll the message up, auto-suppress, fan out to webhooks.
 */
export async function applyEvent(
  tx: Tx,
  orgId: string,
  recipientId: string,
  input: ApplyEventInput,
): Promise<ApplyEventResult> {
  const [row] = await tx
    .select({
      id: schema.emailRecipients.id,
      state: schema.emailRecipients.state,
      address: schema.emailRecipients.address,
      messageId: schema.emailRecipients.messageId,
      projectId: schema.emailMessages.projectId,
      environmentId: schema.emailMessages.environmentId,
    })
    .from(schema.emailRecipients)
    .innerJoin(schema.emailMessages, eq(schema.emailMessages.id, schema.emailRecipients.messageId))
    .where(
      and(
        eq(schema.emailRecipients.organizationId, orgId),
        eq(schema.emailRecipients.id, recipientId),
      ),
    )
    .for('update', { of: schema.emailRecipients });
  if (!row) return { applied: false, reason: 'recipient_missing' };

  const occurredAt = input.occurredAt ?? new Date();
  const payload = input.payload ?? {};
  const [ev] = await tx
    .insert(schema.emailEvents)
    .values({
      organizationId: orgId,
      projectId: row.projectId,
      environmentId: row.environmentId,
      messageId: row.messageId,
      recipientId,
      type: input.type,
      source: input.source,
      provider: input.provider ?? null,
      providerEventId: input.providerEventId ?? null,
      payload,
      dedupeKey: input.dedupeKey,
      occurredAt,
    })
    .onConflictDoNothing()
    .returning({ id: schema.emailEvents.id });
  if (!ev) return { applied: false, reason: 'duplicate' };

  const from = row.state as RecipientState;
  const to = stateAfterEvent(from, input.type);
  if (to !== from) {
    await tx
      .update(schema.emailRecipients)
      .set({ state: to, nextAttemptAt: null })
      .where(eq(schema.emailRecipients.id, recipientId));
    await rollup(tx, orgId, row.messageId);
  }

  const reason = suppressionReasonFor(input.type, payload);
  if (reason) {
    await tx
      .insert(schema.suppressions)
      .values({
        organizationId: orgId,
        projectId: null,
        address: row.address.toLowerCase(),
        reason,
        stream: 'all',
        sourceEventId: ev.id,
      })
      .onConflictDoNothing();
  }

  await fanOutEvents(tx, [
    {
      eventId: ev.id,
      type: input.type,
      occurredAt,
      meta: {
        organizationId: orgId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        messageId: row.messageId,
        recipientId,
        address: row.address,
      },
      payload,
    },
  ]);
  return { applied: true, eventId: ev.id, from, to };
}

/** Projector: recompute every recipient's state of a message from its events (read-only). */
export async function rebuildRecipientStates(
  tx: Tx,
  orgId: string,
  messageId: string,
  replay: (types: string[]) => RecipientState,
): Promise<Map<string, RecipientState>> {
  const evs = await tx
    .select({ recipientId: schema.emailEvents.recipientId, type: schema.emailEvents.type })
    .from(schema.emailEvents)
    .where(
      and(
        eq(schema.emailEvents.organizationId, orgId),
        eq(schema.emailEvents.messageId, messageId),
      ),
    )
    .orderBy(sql`${schema.emailEvents.seq} asc`);
  const by = new Map<string, string[]>();
  for (const e of evs) by.set(e.recipientId, [...(by.get(e.recipientId) ?? []), e.type]);
  return new Map([...by].map(([id, types]) => [id, replay(types)]));
}
