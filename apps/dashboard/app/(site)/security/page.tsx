import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage, siteContext } from '../../../components/site-chrome';
import { contactEmail } from '../../../lib/public-pages';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/security',
  title: 'Security',
  description:
    'How DdotsMail protects your account, your keys and your data: tenant isolation, scoped keys, two-factor sign-in and an audit log.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function Security() {
  const { links } = siteContext();
  const email = contactEmail(links.base);
  return (
    <SitePage
      path="/security"
      eyebrow="Security"
      title="How we protect your account and your mail."
      lede="A summary of the controls built into DdotsMail. It describes how the service works today and is not a certification."
    >
      <div className={s.prose}>
        <h2>Accounts</h2>
        <ul>
          <li>Passwords of at least 12 characters, stored only as salted hashes.</li>
          <li>Email verification before the first sign-in.</li>
          <li>Optional two-factor sign-in with an authenticator app (TOTP).</li>
          <li>
            Role-based access with five roles. Every request is denied unless a role allows it.
          </li>
        </ul>
        <h2>API keys and credentials</h2>
        <ul>
          <li>Keys and SMTP passwords are shown once and stored only as keyed hashes.</li>
          <li>Each key belongs to one environment and carries only the scopes you choose.</li>
          <li>Keys can expire and can be revoked at any time.</li>
          <li>
            DKIM private keys and webhook signing secrets are encrypted at rest (AES-256-GCM).
          </li>
        </ul>
        <h2>Tenant isolation</h2>
        <p>
          Every customer table is protected by database row-level security as well as by checks in
          the application, and an automated test suite tries to read and change other customers’
          data through every route on each build.
        </p>
        <h2>Transport</h2>
        <ul>
          <li>The dashboard and API are served over HTTPS only.</li>
          <li>
            The SMTP relay offers authentication only after TLS (STARTTLS on 587, TLS on 465).
          </li>
          <li>Webhook deliveries are signed so your endpoint can verify they came from us.</li>
          <li>
            Webhook URLs are checked before every delivery so they cannot be pointed at internal
            networks.
          </li>
        </ul>
        <h2>Accountability</h2>
        <p>
          Changes to keys, domains, webhooks, members and suppressions are written to an audit log
          that cannot be edited or deleted, including by our own application.
        </p>
        <h2>Reporting a vulnerability</h2>
        <p>
          Please email <a href={`mailto:${email}?subject=Security%20report`}>{email}</a> with the
          details and steps to reproduce. Give us a reasonable time to fix the issue before sharing
          it publicly, and do not access or change other customers’ data while testing.
        </p>
      </div>
    </SitePage>
  );
}
