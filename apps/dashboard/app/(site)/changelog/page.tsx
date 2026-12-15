import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage } from '../../../components/site-chrome';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/changelog',
  title: 'Changelog',
  description:
    'New features and improvements in DdotsMail, the transactional email API for developers.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

/** Newest first. Add an entry for each release that customers can notice. */
const entries: { date: string; title: string; items: string[] }[] = [
  {
    date: '2026-12-15',
    title: 'Public site pages and dashboard settings',
    items: [
      'Features, pricing, security, status, about and contact pages.',
      'Draft privacy policy, terms of service and acceptable use policy.',
    ],
  },
  {
    date: '2026-12-15',
    title: 'DdotsMail 0.1: first release',
    items: [
      'REST API for sending, with idempotency keys and scheduled sending.',
      'SMTP relay on ports 587 and 465 with per-environment credentials.',
      'Domain verification with SPF, DKIM and DMARC records and automatic re-checks.',
      'Versioned templates with variables and preview.',
      'Message logs with a per-recipient timeline.',
      'Signed webhooks, automatic suppressions for bounces and complaints.',
      'Organizations, projects, sandbox and production environments, roles and an audit log.',
      'Node.js, Python and PHP SDKs and an OpenAPI 3.1 description.',
    ],
  },
];

export default function Changelog() {
  return (
    <SitePage
      path="/changelog"
      eyebrow="Changelog"
      title="What’s new in DdotsMail."
      lede="Product updates, newest first."
    >
      <ol className={s.timeline}>
        {entries.map((e) => (
          <li key={e.title}>
            <time dateTime={e.date}>{e.date}</time>
            <h3>{e.title}</h3>
            <ul>
              {e.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </SitePage>
  );
}
