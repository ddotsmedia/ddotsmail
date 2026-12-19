import { z } from 'zod';

/** Limits are part of the public contract (docs/guides and the OpenAPI spec). */
export const VERIFICATION_LIMITS = {
  defaultTtlSeconds: 600,
  minTtlSeconds: 60,
  maxTtlSeconds: 3600,
  maxCodeAttempts: 5,
  maxSendsPerVerification: 5,
  minSecondsBetweenSends: 30,
  maxSendsPerAddressPerHour: 5,
  maxSendsPerKeyPerMinute: 60,
} as const;

const NO_CTL = /^[^\r\n\0]*$/;
const address = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\r\n\0]*$/, 'control characters are not allowed')
  .pipe(z.email());
const mailbox = z
  .string()
  .trim()
  .max(320)
  .regex(/^[^\r\n\0]*$/, 'control characters are not allowed')
  .refine((v) => {
    const m = /^(?:[^<>"]*|"[^"\r\n]*")\s*<([^<>]+)>$/.exec(v);
    return z.email().safeParse(m ? m[1] : v).success;
  }, 'invalid email address');

const linkUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v);
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      return (u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.username;
    } catch {
      return false;
    }
  }, 'link_url must be an https URL (http only for localhost)');

export const startVerificationSchema = z.object({
  from: mailbox.describe('Sender, on a verified domain of this project.'),
  to: address.describe('The address to verify.'),
  app_name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(NO_CTL, 'control characters are not allowed')
    .optional()
    .describe('Product name shown in the email. Default: the sender domain.'),
  link_url: linkUrl
    .optional()
    .describe('If set, the email also carries a link: this URL with ?token=… appended.'),
  ttl_seconds: z
    .number()
    .int()
    .min(VERIFICATION_LIMITS.minTtlSeconds)
    .max(VERIFICATION_LIMITS.maxTtlSeconds)
    .default(VERIFICATION_LIMITS.defaultTtlSeconds),
});
export type StartVerificationInput = z.infer<typeof startVerificationSchema>;

/** Resend may override nothing: it reuses the original sender, app name and link. */
export const resendVerificationSchema = z.object({});

export const verifyVerificationSchema = z
  .object({
    id: z.string().uuid().optional().describe('Verification id from start. Required with `code`.'),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'code must be 6 digits')
      .optional(),
    token: z.string().trim().min(40).max(200).optional().describe('The token from the email link.'),
  })
  .refine((v) => (v.token !== undefined) !== (v.code !== undefined), {
    message: 'send exactly one of code or token',
  })
  .refine((v) => v.token !== undefined || v.id !== undefined, {
    message: 'id is required with code',
  });
export type VerifyVerificationInput = z.infer<typeof verifyVerificationSchema>;

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** Drop-in DdotsMail-branded verification email. Everything interpolated is escaped. */
export function renderVerificationEmail(i: {
  appName: string;
  code: string;
  link?: string;
  ttlMinutes: number;
}): { subject: string; html: string; text: string } {
  const app = esc(i.appName);
  const mins = Math.max(1, Math.round(i.ttlMinutes));
  const subject = `${i.code} is your ${i.appName.replace(/[\r\n]/g, ' ')} verification code`;
  const linkHtml = i.link
    ? `<p style="margin:24px 0"><a href="${esc(i.link)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">Verify my email</a></p>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f5f6fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111827"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border-radius:12px;padding:32px"><tr><td><h1 style="font-size:18px;margin:0 0 16px">Verify your email for ${app}</h1><p style="margin:0 0 16px;font-size:15px;line-height:1.5">Enter this code to confirm your address:</p><p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:0 0 8px">${esc(i.code)}</p><p style="margin:0;color:#6b7280;font-size:13px">It expires in ${mins} minute${mins === 1 ? '' : 's'}.</p>${linkHtml}<p style="margin:24px 0 0;color:#6b7280;font-size:13px">If you did not request this, you can ignore this email.</p></td></tr></table><p style="color:#9ca3af;font-size:12px;margin:16px 0 0">Sent with DdotsMail</p></td></tr></table></body></html>`;
  const text = [
    `Verify your email for ${i.appName}`,
    '',
    `Your code: ${i.code}`,
    `It expires in ${mins} minute${mins === 1 ? '' : 's'}.`,
    ...(i.link ? ['', `Or open this link: ${i.link}`] : []),
    '',
    'If you did not request this, you can ignore this email.',
    '',
    'Sent with DdotsMail',
  ].join('\n');
  return { subject, html, text };
}
