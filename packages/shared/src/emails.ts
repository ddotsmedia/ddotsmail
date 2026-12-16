import { z } from 'zod';

/** Limits are part of the public contract. */
export const EMAIL_LIMITS = {
  maxRecipients: 50,
  maxSubjectLength: 998,
  maxBodyBytes: 1_000_000,
  maxTags: 10,
  maxHeaders: 20,
} as const;

const NO_CTL = /^[^\r\n\0]*$/;
const address = z
  .string()
  .trim()
  .max(254)
  .regex(NO_CTL, 'control characters are not allowed')
  .pipe(z.email());

/** "Name <a@b.com>" or "a@b.com". Returns the mailbox for validation. */
const mailbox = z
  .string()
  .trim()
  .max(320)
  .regex(NO_CTL, 'control characters are not allowed')
  .refine((v) => {
    const m = /^(?:[^<>"]*|"[^"\r\n]*")\s*<([^<>]+)>$/.exec(v);
    return z.email().safeParse(m ? m[1] : v).success;
  }, 'invalid email address');

/** Headers a caller may not set: the engine owns addressing, routing and message identity. */
const FORBIDDEN_HEADERS = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'sender',
  'return-path',
  'received',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
  'dkim-signature',
  'authentication-results',
  'resent-from',
  'resent-to',
  'x-original-to',
]);

const headerName = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,64}$/, 'invalid header name')
  .refine((n) => !FORBIDDEN_HEADERS.has(n.toLowerCase()), 'this header cannot be set');
const headerValue = z.string().max(998).regex(NO_CTL, 'control characters are not allowed');

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;
const body = z
  .string()
  .refine((s) => utf8Bytes(s) <= EMAIL_LIMITS.maxBodyBytes, 'body too large (max 1 MB)');

export const submitEmailSchema = z
  .object({
    from: mailbox,
    to: z
      .array(address)
      .min(1)
      .max(EMAIL_LIMITS.maxRecipients)
      .describe('Recipients. At most 50 addresses across to, cc and bcc combined, no duplicates.'),
    cc: z
      .array(address)
      .max(EMAIL_LIMITS.maxRecipients)
      .default([])
      .describe('Counts toward the 50 total.'),
    bcc: z
      .array(address)
      .max(EMAIL_LIMITS.maxRecipients)
      .default([])
      .describe('Counts toward the 50 total.'),
    reply_to: z.array(mailbox).max(5).optional(),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(EMAIL_LIMITS.maxSubjectLength)
      .regex(NO_CTL, 'control characters are not allowed')
      .optional(),
    html: body.optional(),
    text: body.optional(),
    headers: z
      .record(headerName, headerValue)
      .refine((h) => Object.keys(h).length <= EMAIL_LIMITS.maxHeaders, 'too many headers')
      .default({}),
    tags: z
      .array(
        z.object({
          name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
          value: z.string().regex(/^[A-Za-z0-9_.@-]{1,256}$/),
        }),
      )
      .max(EMAIL_LIMITS.maxTags)
      .default([]),
    /** Send a published template instead of html/text. Variables are checked against the template's schema. */
    template: z
      .object({
        id: z.string().uuid(),
        variables: z
          .record(
            z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/),
            z.union([z.string(), z.number(), z.boolean()]),
          )
          .default({}),
      })
      .optional(),
    stream: z.enum(['transactional', 'marketing']).default('transactional'),
    scheduled_at: z.coerce
      .date()
      .meta({
        type: 'string',
        format: 'date-time',
        description:
          'ISO 8601 date-time with a timezone, for example 2026-12-20T09:00:00Z. Omit to send now. Scheduled messages cannot be cancelled or rescheduled yet.',
      })
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.template) {
      if (v.html !== undefined || v.text !== undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['template'],
          message: 'template cannot be combined with html or text',
        });
    } else {
      if (v.subject === undefined || v.subject === '')
        ctx.addIssue({ code: 'custom', path: ['subject'], message: 'subject is required' });
      if (v.html === undefined && v.text === undefined)
        ctx.addIssue({ code: 'custom', path: ['html'], message: 'html or text is required' });
    }
    const all = [...v.to, ...v.cc, ...v.bcc].map((a) => a.toLowerCase());
    if (all.length > EMAIL_LIMITS.maxRecipients) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `at most ${EMAIL_LIMITS.maxRecipients} recipients in total`,
      });
    }
    if (new Set(all).size !== all.length) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'duplicate recipient addresses' });
    }
  });

export type SubmitEmailInput = z.infer<typeof submitEmailSchema>;

export const RECIPIENT_STATES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'suppressed',
  'failed',
  'deferred',
] as const;
export type RecipientState = (typeof RECIPIENT_STATES)[number];

export const EMAIL_EVENT_TYPES = [
  'queued',
  'sent',
  'delivered',
  'deferred',
  'bounced',
  'complained',
  'opened',
  'clicked',
  'suppressed',
  'failed',
] as const;
export type EmailEventType = (typeof EMAIL_EVENT_TYPES)[number];
