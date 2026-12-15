import { describe, expect, it } from 'vitest';
import { renderFirstParty } from './index.js';

const invite = {
  orgName: 'Acme',
  inviterName: 'Ann',
  acceptUrl: 'https://app.example.com/accept?t=abc',
  role: 'developer',
};

describe('first-party templates', () => {
  it('invite matches its snapshot (html and text)', async () => {
    const r = await renderFirstParty('invite', invite);
    expect(r.subject).toBe('Ann invited you to Acme');
    expect(r.html).toMatchSnapshot();
    expect(r.text).toMatchSnapshot();
  });

  it('verify email matches its snapshot', async () => {
    const r = await renderFirstParty('verify_email', {
      name: 'Ann',
      verifyUrl: 'https://app.example.com/verify?t=1',
    });
    expect(r.html).toMatchSnapshot();
    expect(r.text).toMatch(/confirm your email/i);
  });

  it('escapes text props and refuses non-http links', async () => {
    const r = await renderFirstParty('invite', { ...invite, orgName: '<script>alert(1)</script>' });
    expect(r.html).not.toContain('<script>alert(1)</script>');
    expect(r.html).toContain('&lt;script&gt;');
    await expect(
      renderFirstParty('invite', { ...invite, acceptUrl: 'javascript:alert(1)' }),
    ).rejects.toThrow(/http/);
  });

  it('keeps newlines out of the subject', async () => {
    const r = await renderFirstParty('invite', { ...invite, inviterName: 'Ann\r\nBcc: x@y.z' });
    expect(r.subject).not.toMatch(/[\r\n]/);
  });
});
