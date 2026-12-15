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

/**
 * Pure replay step: the recipient state after an event of `type` was recorded.
 * Used by inbound events (live) and by the projector rebuild, so both always agree.
 * Unknown or not-allowed combinations leave the state unchanged (out-of-order events are no-ops).
 */
export function stateAfterEvent(state: RecipientState, type: string): RecipientState {
  const open = state === 'queued' || state === 'deferred' || state === 'sending';
  switch (type) {
    case 'sent':
      return open ? 'sent' : state;
    case 'deferred':
      return open ? 'deferred' : state;
    case 'failed':
      return open ? 'failed' : state;
    case 'delivered':
      return transition(state, 'delivered') ?? state;
    case 'bounced':
      return transition(state, 'bounced') ?? state;
    case 'complained':
      return transition(state, 'complained') ?? state;
    case 'suppressed':
      return transition(state, 'suppress') ?? state;
    default:
      return state;
  }
}

/** Rebuilds a recipient's state from its ordered event types. */
export function replayState(types: readonly string[]): RecipientState {
  return types.reduce<RecipientState>((s, t) => stateAfterEvent(s, t), 'queued');
}
