/** Event names offered in the webhook form (a subset of the API's email.* events). */
export const WEBHOOK_EVENTS = [
  'email.sent',
  'email.delivered',
  'email.deferred',
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'email.failed',
] as const;
