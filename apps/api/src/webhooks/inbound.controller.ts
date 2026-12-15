import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql, withTenant, type Db } from '@ddotmail/db';
import { applyEvent } from '@ddotmail/engine';
import type { EmailEventType } from '@ddotmail/shared';
import { Public } from '../access/access.js';
import { DB } from '../auth/tokens.js';
import { INBOUND_SECRETS, type InboundSecrets } from '../keys/tokens.js';
import { verifySvix } from './svix.js';

const payload = z.object({
  type: z.string().max(100),
  created_at: z.coerce.date().optional(),
  data: z
    .object({
      email_id: z.string().min(1).max(200),
      to: z.array(z.string().max(320)).max(100).optional(),
      bounce: z
        .object({ type: z.string().optional(), message: z.string().max(1000).optional() })
        .optional(),
      reason: z.string().max(1000).optional(),
    })
    .passthrough(),
});

const MAP: Record<string, EmailEventType | undefined> = {
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'deferred',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.failed': 'failed',
};
/** Acknowledged but intentionally not recorded: sent is recorded by our own worker; tracking is off (D7). */
const IGNORED = new Set(['email.sent', 'email.opened', 'email.clicked', 'email.received']);

/**
 * Provider callbacks. Authenticity is the signature over the raw body; there is no session or key.
 * When no secret is configured the endpoint does not exist (404), so it cannot be probed or abused.
 */
@Controller('webhooks')
export class InboundWebhooksController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(INBOUND_SECRETS) private readonly secrets: InboundSecrets,
  ) {}

  @Post('resend')
  @Public()
  @HttpCode(200)
  async resend(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('svix-id') id?: string,
    @Headers('svix-timestamp') timestamp?: string,
    @Headers('svix-signature') signature?: string,
  ) {
    if (!this.secrets.resend) throw new NotFoundException();
    if (!req.rawBody || !verifySvix(this.secrets.resend, { id, timestamp, signature }, req.rawBody))
      throw new UnauthorizedException();

    const parsed = payload.safeParse(req.body);
    if (!parsed.success) return { received: true, ignored: 'unrecognized_payload' };
    const evt = parsed.data;
    if (IGNORED.has(evt.type)) return { received: true, ignored: evt.type };
    const type = MAP[evt.type];
    if (!type) return { received: true, ignored: evt.type };

    const found = (
      await this.db.execute<{ recipient_id: string; organization_id: string; address: string }>(
        sql`select recipient_id, organization_id, address from recipient_lookup_by_provider(${evt.data.email_id})`,
      )
    ).rows;
    // Not ours, or our own commit of the provider id has not landed yet: let the provider retry.
    if (found.length === 0) throw new NotFoundException({ error: 'unknown_email' });

    const wanted = evt.data.to ? new Set(evt.data.to.map((a) => a.toLowerCase())) : undefined;
    const targets = found.filter((r) => !wanted || wanted.has(r.address.toLowerCase()));
    const bounceType =
      evt.data.bounce?.type?.toLowerCase() === 'permanent' ? 'permanent' : 'transient';
    let applied = 0;
    for (const r of targets) {
      const res = await withTenant(this.db, { orgId: r.organization_id }, (tx) =>
        applyEvent(tx, r.organization_id, r.recipient_id, {
          type,
          source: 'provider',
          provider: 'resend',
          providerEventId: `${id}:${r.recipient_id}`,
          dedupeKey: `resend:${id}:${r.recipient_id}`,
          occurredAt: evt.created_at,
          payload: {
            ...(type === 'bounced'
              ? { bounce_type: bounceType, message: evt.data.bounce?.message }
              : {}),
            ...(evt.data.reason ? { reason: evt.data.reason } : {}),
          },
        }),
      );
      if (res.applied) applied++;
    }
    return { received: true, applied };
  }
}
