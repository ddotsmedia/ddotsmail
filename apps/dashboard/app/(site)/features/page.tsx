import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage, siteContext } from '../../../components/site-chrome';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/features',
  title: 'Features: transactional email API, SMTP, templates and webhooks',
  description:
    'REST API, SMTP relay, verified domains, templates, logs, webhooks, suppressions, teams and audit logs.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

type Group = { title: string; items: { tag: string; title: string; body: string }[] };

const groups: Group[] = [
  {
    title: 'Sending',
    items: [
      {
        tag: 'API',
        title: 'REST API',
        body: 'POST /v1/emails with to, cc, bcc, reply-to, HTML and text bodies, custom headers and tags. A 202 comes back as soon as the message is queued.',
      },
      {
        tag: 'SMTP',
        title: 'SMTP relay',
        body: 'Ports 587 (STARTTLS) and 465 (TLS) with credentials per environment. Authentication is only offered after TLS.',
      },
      {
        tag: 'IDEM',
        title: 'Idempotency keys',
        body: 'Send the same Idempotency-Key twice and you get the first result back, not a second email.',
      },
      {
        tag: 'TIME',
        title: 'Scheduled sending',
        body: 'Queue a message now and have it go out at a time you choose.',
      },
      {
        tag: 'RETRY',
        title: 'Automatic retries',
        body: 'Temporary failures are retried with backoff for up to 24 hours, with failover between upstream providers.',
      },
      {
        tag: 'BOX',
        title: 'Sandbox environments',
        body: 'Every project has a development sandbox that records messages without delivering them, plus production.',
      },
    ],
  },
  {
    title: 'Deliverability',
    items: [
      {
        tag: 'DNS',
        title: 'Domain verification',
        body: 'SPF, DKIM (a 2048-bit key per domain), ownership and DMARC records, re-checked automatically.',
      },
      {
        tag: 'SUP',
        title: 'Suppression list',
        body: 'Hard bounces and complaints are suppressed automatically. Add or remove addresses by hand, with an audit trail.',
      },
      {
        tag: 'RATE',
        title: 'Bounce and complaint guard',
        body: 'Bounce and complaint rates are watched over 7 days so one bad list cannot hurt everyone’s reputation.',
      },
    ],
  },
  {
    title: 'Visibility',
    items: [
      {
        tag: 'LOG',
        title: 'Message logs',
        body: 'Search every message and open its timeline: queued, sent, delivered, bounced or complained, with each delivery attempt.',
      },
      {
        tag: 'HOOK',
        title: 'Webhooks',
        body: 'Signed event deliveries to your HTTPS endpoint, retried for about a day and paused automatically if your endpoint keeps failing.',
      },
      {
        tag: 'USE',
        title: 'Usage',
        body: 'Daily usage per project and per stream, in the dashboard and through the API.',
      },
    ],
  },
  {
    title: 'Developer experience',
    items: [
      {
        tag: 'TPL',
        title: 'Templates',
        body: 'Versioned templates with {{variables}}, preview before you publish, and send by template id.',
      },
      {
        tag: 'SDK',
        title: 'SDKs',
        body: 'Official Node.js, Python and PHP clients that retry only when it is safe to.',
      },
      {
        tag: 'OAS',
        title: 'OpenAPI 3.1',
        body: 'A machine-readable API description, generated from the same schemas the API validates with.',
      },
    ],
  },
  {
    title: 'Teams and security',
    items: [
      {
        tag: 'TEAM',
        title: 'Organizations and roles',
        body: 'Each member gets one of five roles: owner, admin, developer, billing or viewer.',
      },
      {
        tag: '2FA',
        title: 'Two-factor sign-in',
        body: 'Protect accounts with authenticator-app codes.',
      },
      {
        tag: 'AUD',
        title: 'Audit log',
        body: 'Every change to keys, domains, webhooks, members and suppressions is recorded and cannot be edited.',
      },
      {
        tag: 'KEY',
        title: 'Scoped API keys',
        body: 'Keys are tied to one environment, carry only the scopes you pick, can expire, and are shown only once.',
      },
    ],
  },
];

export default function Features() {
  const { links } = siteContext();
  return (
    <SitePage
      path="/features"
      eyebrow="Features"
      title="Everything you need to send transactional email."
      lede="One account gives you the API, SMTP, domains, templates, logs and webhooks. No add-ons to unlock."
    >
      {groups.map((g) => (
        <section key={g.title} style={{ marginBottom: '3rem' }}>
          <h2 className={s.h2} style={{ marginBottom: '1.25rem' }}>
            {g.title}
          </h2>
          <div className={s.grid}>
            {g.items.map((f) => (
              <article key={f.title} className={s.card}>
                <span className={s.tag}>{f.tag}</span>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </article>
            ))}
          </div>
        </section>
      ))}
      <div className={s.ctaRow}>
        <a className={s.btnPrimaryLg} href="/sign-in?mode=sign-up">
          Start sending free
        </a>
        <a className={s.btnGhostLg} href={links.docs}>
          Read the docs
        </a>
      </div>
    </SitePage>
  );
}
