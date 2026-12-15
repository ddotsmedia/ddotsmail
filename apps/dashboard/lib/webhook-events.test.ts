import { describe, expect, it } from 'vitest';
import { EMAIL_EVENT_TYPES } from '../../../packages/shared/src/emails';
import { WEBHOOK_EVENTS } from './webhook-events';

describe('webhook event choices', () => {
  it('are all valid API event names', () => {
    const valid = new Set(EMAIL_EVENT_TYPES.map((t) => `email.${t}`));
    for (const e of WEBHOOK_EVENTS) expect(valid.has(e), e).toBe(true);
  });
});
