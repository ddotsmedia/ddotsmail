import type { Metadata } from 'next';
import { pageMetadata } from '../../../../lib/seo';
import { SitePage, siteContext } from '../../../../components/site-chrome';
import { LegalDraftNotice } from '../../../../components/legal-draft';
import { contactEmail } from '../../../../lib/public-pages';
import s from '../../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/legal/privacy',
  title: 'Privacy policy',
  description: 'How DdotsMail collects and uses personal data.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function Privacy() {
  const { links } = siteContext();
  const email = contactEmail(links.base);
  return (
    <SitePage
      path="/legal/privacy"
      eyebrow="Legal"
      title="Privacy policy"
      lede="Draft last revised 16 December 2026"
    >
      <div className={s.prose}>
        <LegalDraftNotice />
        <h2>Who we are</h2>
        <p>
          DdotsMail is operated by Ddotsmedia [legal entity name, registered address]. For the data
          you give us about yourself and your team, we are the controller. For the email content and
          recipient addresses you send through DdotsMail, you are the controller and we process that
          data on your behalf.
        </p>
        <h2>What we collect</h2>
        <ul>
          <li>Account data: name, email address, password hash and two-factor settings.</li>
          <li>Organization data: organization and project names, members and their roles.</li>
          <li>
            Sending data: messages you send (sender, recipients, subject, body, headers and tags)
            and delivery events such as delivered, bounced or complained.
          </li>
          <li>
            Technical data: IP addresses and request logs used for security and abuse prevention.
          </li>
          <li>Billing data, once paid plans open, handled by our payment provider.</li>
        </ul>
        <h2>How we use it</h2>
        <ul>
          <li>To provide the service: deliver your email and show you what happened to it.</li>
          <li>To keep the service secure and to prevent spam and abuse.</li>
          <li>To contact you about your account, security issues and changes to the service.</li>
        </ul>
        <p>We do not sell personal data and we do not use your email content for advertising.</p>
        <h2>Processors</h2>
        <p>
          DdotsMail delivers email directly from servers operated by Ddotsmedia and does not send
          your messages through a third-party email delivery provider. If that changes, we will list
          each provider here before it receives your data. [Hosting provider and data location.]
        </p>
        <h2>Retention</h2>
        <p>
          Message content and events are kept for [period]. Suppressed addresses are kept while the
          suppression is active so we can keep honouring it. Audit logs are kept for [period].
          Account data is deleted [period] after an account is closed.
        </p>
        <h2>Your rights</h2>
        <p>
          You can ask for access to, correction of, or deletion of your personal data, and you can
          object to processing, by emailing <a href={`mailto:${email}`}>{email}</a>. If you received
          email from one of our customers, contact that sender first, since they control that data.
        </p>
        <h2>Changes</h2>
        <p>We will post changes on this page and tell account owners about material changes.</p>
      </div>
    </SitePage>
  );
}
