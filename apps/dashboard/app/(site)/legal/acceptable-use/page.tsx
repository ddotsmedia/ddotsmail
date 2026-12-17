import type { Metadata } from 'next';
import { pageMetadata } from '../../../../lib/seo';
import { SitePage, siteContext } from '../../../../components/site-chrome';
import { LegalDraftNotice } from '../../../../components/legal-draft';
import { contactEmail } from '../../../../lib/public-pages';
import s from '../../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/legal/acceptable-use',
  title: 'Acceptable use policy',
  description: 'What you may and may not send with DdotsMail.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function AcceptableUse() {
  const { links } = siteContext();
  const email = contactEmail(links.base);
  return (
    <SitePage
      path="/legal/acceptable-use"
      eyebrow="Legal"
      title="Acceptable use policy"
      lede="Draft last revised 16 December 2026"
    >
      <div className={s.prose}>
        <LegalDraftNotice />
        <p>
          DdotsMail is for email that recipients expect: account messages, receipts, notifications
          and similar transactional mail. This policy protects recipients and every customer who
          shares our sending reputation.
        </p>
        <h2>You must</h2>
        <ul>
          <li>Send only to people who gave you their address and expect your email.</li>
          <li>Send only from domains you own and have verified.</li>
          <li>Identify yourself clearly as the sender.</li>
          <li>Honour unsubscribe and removal requests promptly where they apply.</li>
          <li>Follow the anti-spam and privacy laws that apply to you and your recipients.</li>
        </ul>
        <h2>You must not send</h2>
        <ul>
          <li>Unsolicited bulk email, or mail to purchased, rented or scraped lists.</li>
          <li>Phishing, malware, or content that impersonates another person or company.</li>
          <li>Illegal content, or content that promotes illegal activity.</li>
          <li>Content meant to harass, threaten or defraud.</li>
        </ul>
        <h2>Bounces and complaints</h2>
        <p>
          We monitor bounce and complaint rates over a rolling 7-day window. Accounts with high
          rates get a warning and may have sending paused automatically until the cause is fixed.
          Bounced and complaining addresses are suppressed automatically.
        </p>
        <h2>Reporting abuse</h2>
        <p>
          If you received email through DdotsMail that you did not ask for, forward it with its
          headers to <a href={`mailto:${email}?subject=Abuse%20report`}>{email}</a>.
        </p>
      </div>
    </SitePage>
  );
}
