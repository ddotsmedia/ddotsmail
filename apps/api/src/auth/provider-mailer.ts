import type { ProviderAdapter } from '@ddotmail/providers';
import type { AuthMailer } from './auth.js';

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function body(title: string, line: string, cta: string, url: string) {
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#f6f7f9;padding:24px">
<div style="max-width:520px;margin:auto;background:#fff;border:1px solid #e2e5ea;border-radius:8px;padding:24px">
<h1 style="font-size:20px">${esc(title)}</h1><p>${esc(line)}</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#2d5bff;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(cta)}</a></p>
<p style="color:#5b6270;font-size:13px">If the button does not work, open this link:<br>${esc(url)}</p>
<p style="color:#5b6270;font-size:13px">If you did not ask for this, ignore this email.</p>
</div></body></html>`;
  const text = `${title}\n\n${line}\n\n${cta}: ${url}\n\nIf you did not ask for this, ignore this email.`;
  return { html, text };
}

/**
 * Sends account emails (verification, password reset) straight through the configured sending
 * providers, in order, stopping at the first that accepts. Failures are logged without the link.
 * With no provider configured it only logs, and the dashboard tells the user email is not set up.
 */
export function createProviderMailer(o: {
  providers: ProviderAdapter[];
  from: string;
  log?: (msg: string) => void;
}): AuthMailer & { configured: boolean } {
  const log = o.log ?? ((m: string) => console.log(m));
  async function send(
    to: string,
    subject: string,
    content: { html: string; text: string },
    key: string,
  ) {
    if (!o.providers.length) {
      log(`[auth] no sending provider configured: ${subject.toLowerCase()} for ${to} was not sent`);
      return;
    }
    for (const p of o.providers) {
      try {
        const r = await p.send({
          from: o.from,
          to: [to],
          subject,
          ...content,
          idempotencyKey: key,
        });
        if (r.outcome === 'ok') {
          log(`[auth] ${subject.toLowerCase()} sent to ${to} via ${p.name}`);
          return;
        }
        log(
          `[auth] ${p.name} did not accept ${subject.toLowerCase()} for ${to}: ${r.outcome} ${r.code}`,
        );
      } catch (e) {
        log(`[auth] ${p.name} failed for ${to}: ${(e as Error).message}`);
      }
    }
  }
  return {
    configured: o.providers.length > 0,
    async sendVerification(to, url, token) {
      await send(
        to,
        'Confirm your email address',
        body(
          'Confirm your email',
          'Confirm your address to finish creating your DdotsMail account.',
          'Confirm email',
          url,
        ),
        `auth-verify-${token.slice(0, 32)}`,
      );
    },
    async sendPasswordReset(to, url, token) {
      await send(
        to,
        'Reset your password',
        body(
          'Reset your password',
          'Someone asked to reset the password of your DdotsMail account.',
          'Choose a new password',
          url,
        ),
        `auth-reset-${token.slice(0, 32)}`,
      );
    },
  };
}
