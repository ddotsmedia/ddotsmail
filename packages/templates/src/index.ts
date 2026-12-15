import { createElement } from 'react';
import { render } from '@react-email/render';
import { Invite, VerifyEmail, type InviteProps, type VerifyProps } from './templates.js';

export type FirstPartyTemplates = {
  invite: InviteProps;
  verify_email: VerifyProps;
};
export type FirstPartyName = keyof FirstPartyTemplates;

const SUBJECTS: { [K in FirstPartyName]: (p: FirstPartyTemplates[K]) => string } = {
  invite: (p) => `${p.inviterName} invited you to ${p.orgName}`.replace(/[\r\n]+/g, ' '),
  verify_email: () => 'Confirm your email address',
};

const isHttpUrl = (u: unknown) => {
  try {
    return typeof u === 'string' && ['https:', 'http:'].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};

/**
 * Renders a first-party template by name. The set is closed (a lookup table, not user-supplied
 * code) and link props must be http(s) URLs, so props cannot smuggle `javascript:` links.
 */
export async function renderFirstParty<K extends FirstPartyName>(
  name: K,
  props: FirstPartyTemplates[K],
): Promise<{ subject: string; html: string; text: string }> {
  for (const [k, v] of Object.entries(props))
    if (k.endsWith('Url') && !isHttpUrl(v)) throw new Error(`${k} must be an http(s) URL`);
  const el =
    name === 'invite'
      ? createElement(Invite, props as InviteProps)
      : createElement(VerifyEmail, props as VerifyProps);
  const [html, text] = await Promise.all([render(el), render(el, { plainText: true })]);
  return { subject: SUBJECTS[name](props), html, text };
}
