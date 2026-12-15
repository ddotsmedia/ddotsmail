/** Plain-text files served at /llms.txt and /.well-known/security.txt. */
import { contactEmail } from './public-pages';
import { siteLinks } from './site';
import { siteOrigin } from './seo';

/** RFC 9116 security.txt. Expires is always one year ahead, so the file never goes stale. */
export function securityTxt(now = new Date(), origin = siteOrigin()): string {
  const email = contactEmail(siteLinks(null, process.env.BASE_DOMAIN).base);
  const expires = new Date(now.getTime() + 365 * 24 * 3600 * 1000)
    .toISOString()
    .replace(/\.\d+Z$/, 'Z');
  return [
    `Contact: mailto:${email}`,
    `Expires: ${expires}`,
    `Policy: ${origin}/security`,
    `Canonical: ${origin}/.well-known/security.txt`,
    'Preferred-Languages: en',
    '',
  ].join('\n');
}

/** Short, machine-readable summary of the product for answer engines (llmstxt.org format). */
export function llmsTxt(origin = siteOrigin()): string {
  return `# DdotsMail

> DdotsMail is a transactional email API and SMTP relay for developers, built and run by Ddotsmedia. Send sign-up confirmations, password resets, receipts and notifications from your own verified domain with a REST API (POST /v1/emails) or SMTP (587 STARTTLS, 465 TLS).

- Free plan: $0/month, 3,000 emails a month, 100 a day, every feature included. Paid plans (Pro, Scale) are not priced yet.
- Included on every plan: REST API and SMTP relay, verified domains (SPF, DKIM, return-path, re-checked automatically), versioned templates, message logs with a per-recipient event timeline, signed webhooks with retries, suppression list, organizations with five roles, two-factor sign-in, scoped expiring API keys and an immutable audit log.
- Not for bulk marketing to lists collected without consent.

## Product

- [Features](${origin}/features): everything the API, SMTP relay and dashboard do
- [Pricing](${origin}/pricing): plans, limits and FAQ
- [Security](${origin}/security): tenant isolation, keys, encryption and audit log
- [Status](${origin}/status): live status of the API and dashboard
- [Changelog](${origin}/changelog)

## Docs

- [Quickstart](${origin}/docs/quickstart.html): send a first email
- [Sending email](${origin}/docs/sending.html)
- [Domains](${origin}/docs/domains.html): DNS records and verification
- [SMTP](${origin}/docs/smtp.html)
- [Webhooks](${origin}/docs/webhooks.html)
- [API reference](${origin}/docs/reference.html) and [OpenAPI 3.1 document](${origin}/docs/openapi.json)
`;
}
