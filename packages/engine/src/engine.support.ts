import { schema, uuidv7, type Db } from '@ddotmail/db';
import type { ProviderAdapter, ProviderResult, ProviderSendRequest } from '@ddotmail/providers';
import { createTestDb, type TestDb } from '@ddotmail/db/testing';

export type Fixture = { t: TestDb; orgId: string; projectId: string; environmentId: string };

export async function createFixture(): Promise<Fixture> {
  const t = await createTestDb();
  const orgId = uuidv7();
  const projectId = uuidv7();
  const environmentId = uuidv7();
  await t.admin
    .insert(schema.organizations)
    .values({ id: orgId, name: 'E', slug: `e-${orgId.slice(-8)}` });
  await t.admin
    .insert(schema.projects)
    .values({ id: projectId, organizationId: orgId, name: 'P', slug: 'p' });
  await t.admin
    .insert(schema.environments)
    .values({ id: environmentId, organizationId: orgId, projectId, name: 'production' });
  return { t, orgId, projectId, environmentId };
}

export async function seedMessage(
  db: Db,
  f: Fixture,
  opts: { to?: string[]; cc?: string[]; nextAttemptAt?: Date; outbox?: boolean } = {},
): Promise<{ messageId: string; recipientIds: string[] }> {
  const messageId = uuidv7();
  await db.insert(schema.emailMessages).values({
    id: messageId,
    organizationId: f.orgId,
    projectId: f.projectId,
    environmentId: f.environmentId,
    fromAddress: 'a@acme.dev',
    subject: 'Hello',
    html: '<p>x</p>',
  });
  const rows = [
    ...(opts.to ?? ['t@example.com']).map((address) => ({ type: 'to', address })),
    ...(opts.cc ?? []).map((address) => ({ type: 'cc', address })),
  ].map((r) => ({ ...r, id: uuidv7() }));
  await db.insert(schema.emailRecipients).values(
    rows.map((r) => ({
      id: r.id,
      organizationId: f.orgId,
      messageId,
      type: r.type,
      address: r.address,
      state: 'queued',
      nextAttemptAt: opts.nextAttemptAt ?? new Date(Date.now() - 1000),
    })),
  );
  if (opts.outbox !== false) {
    await db.insert(schema.outboxEvents).values({
      organizationId: f.orgId,
      aggregateType: 'email_message',
      aggregateId: messageId,
      topic: 'email.submitted',
      payload: { messageId },
      availableAt: new Date(Date.now() - 1000),
    });
  }
  return { messageId, recipientIds: rows.map((r) => r.id) };
}

/** Fake provider with a delivery ledger that dedupes on the idempotency key, like Resend. */
export class FakeProvider implements ProviderAdapter {
  calls = 0;
  /** When > 0, the next sends are accepted (recorded in the ledger) but the answer is lost: a timeout. */
  acceptThenTimeout = 0;

  constructor(readonly name = 'fake') {}
  /** idempotency key -> provider message id (the "real" deliveries). */
  ledger = new Map<string, string>();
  script: ProviderResult[] = [];
  default: ProviderResult | 'ok' = 'ok';
  delayMs = 0;
  last?: ProviderSendRequest;

  async send(req: ProviderSendRequest): Promise<ProviderResult> {
    this.calls++;
    this.last = req;
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const next = this.script.shift() ?? this.default;
    if (this.acceptThenTimeout > 0 && next === 'ok') {
      this.acceptThenTimeout--;
      if (!this.ledger.has(req.idempotencyKey))
        this.ledger.set(req.idempotencyKey, `lost_${this.ledger.size + 1}`);
      return { outcome: 'transient', code: 'timeout' };
    }
    if (next !== 'ok') return next;
    let id = this.ledger.get(req.idempotencyKey);
    if (!id) {
      id = `prov_${this.ledger.size + 1}_${req.idempotencyKey.slice(-6)}`;
      this.ledger.set(req.idempotencyKey, id);
    }
    return { outcome: 'ok', providerMessageId: id };
  }
}
