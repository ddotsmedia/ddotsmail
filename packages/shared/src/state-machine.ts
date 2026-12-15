import type { RecipientState } from './emails.js';

export type RecipientEvent =
  | 'claim'
  | 'provider_ok'
  | 'transient_failure'
  | 'permanent_failure'
  | 'give_up'
  | 'delivered'
  | 'bounced'
  | 'complained'
  | 'suppress'
  | 'recover';

/** queued > sending > sent > delivered; sending > deferred > sending; sent > bounced|complained; queued > suppressed; non-terminal > failed. */
const TRANSITIONS: Record<RecipientState, Partial<Record<RecipientEvent, RecipientState>>> = {
  queued: { claim: 'sending', suppress: 'suppressed', give_up: 'failed' },
  deferred: { claim: 'sending', suppress: 'suppressed', give_up: 'failed' },
  sending: {
    provider_ok: 'sent',
    transient_failure: 'deferred',
    permanent_failure: 'failed',
    give_up: 'failed',
    recover: 'deferred',
  },
  sent: { delivered: 'delivered', bounced: 'bounced', complained: 'complained' },
  delivered: { complained: 'complained', bounced: 'bounced' },
  bounced: {},
  complained: {},
  suppressed: {},
  failed: {},
};

export const TERMINAL_STATES: readonly RecipientState[] = [
  'bounced',
  'complained',
  'suppressed',
  'failed',
];

export const isTerminal = (s: RecipientState) => TERMINAL_STATES.includes(s);

/** Returns the next state, or null when the event is not allowed from `state` (callers must treat that as a no-op). */
export function transition(state: RecipientState, event: RecipientEvent): RecipientState | null {
  return TRANSITIONS[state][event] ?? null;
}

export function allowedEvents(state: RecipientState): RecipientEvent[] {
  return Object.keys(TRANSITIONS[state]) as RecipientEvent[];
}
