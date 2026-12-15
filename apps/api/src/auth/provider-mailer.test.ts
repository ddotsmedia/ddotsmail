import { describe, expect, it } from 'vitest';
import type { ProviderAdapter, ProviderSendRequest } from '@ddotmail/providers';
import { createProviderMailer } from './provider-mailer.js';

const fake = (
  name: string,
  outcome: 'ok' | 'permanent' | 'throw',
  sent: ProviderSendRequest[],
): ProviderAdapter => ({
  name,
  async send(req) {
    sent.push(req);
    if (outcome === 'throw') throw new Error('network');
    return outcome === 'ok'
      ? { outcome: 'ok', providerMessageId: 'x' }
      : { outcome: 'permanent', code: 'invalid_from' };
  },
});

describe('provider mailer', () => {
  it('sends the verification link through the first provider that accepts', async () => {
    const sent: ProviderSendRequest[] = [];
    const logs: string[] = [];
    const m = createProviderMailer({
      providers: [fake('a', 'throw', sent), fake('b', 'permanent', sent), fake('c', 'ok', sent)],
      from: 'DdotsMail <no-reply@ddotsmail.com>',
      log: (l) => logs.push(l),
    });
    await m.sendVerification(
      'u@example.com',
      'https://api.example.com/auth/verify-email?token=t<1>',
      'tok',
    );
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ to: ['u@example.com'], subject: 'Confirm your email address' });
    expect(sent[2]!.html).toContain('token=t&lt;1&gt;');
    expect(sent[2]!.text).toContain('token=t<1>');
    expect(logs.join('\n')).not.toContain('token=');
    expect(logs.at(-1)).toContain('via c');
  });

  it('without providers it only logs and reports not configured', async () => {
    const logs: string[] = [];
    const m = createProviderMailer({ providers: [], from: 'x@y.z', log: (l) => logs.push(l) });
    expect(m.configured).toBe(false);
    await m.sendPasswordReset!('u@example.com', 'https://x/reset', 'tok');
    expect(logs[0]).toContain('no sending provider configured');
  });
});
