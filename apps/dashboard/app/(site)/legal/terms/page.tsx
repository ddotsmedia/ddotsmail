import type { Metadata } from 'next';
import { pageMetadata } from '../../../../lib/seo';
import { SitePage, siteContext } from '../../../../components/site-chrome';
import { LegalDraftNotice } from '../../../../components/legal-draft';
import { contactEmail } from '../../../../lib/public-pages';
import s from '../../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/legal/terms',
  title: 'Terms of service',
  description: 'The terms for using DdotsMail.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function Terms() {
  const { links } = siteContext();
  const email = contactEmail(links.base);
  return (
    <SitePage
      path="/legal/terms"
      eyebrow="Legal"
      title="Terms of service"
      lede="Draft last revised 16 December 2026"
    >
      <div className={s.prose}>
        <LegalDraftNotice />
        <h2>1. Agreement</h2>
        <p>
          These terms are an agreement between you and Ddotsmedia [legal entity name] for the use of
          DdotsMail. By creating an account you accept them on behalf of yourself or the
          organization you represent.
        </p>
        <h2>2. Your account</h2>
        <p>
          Keep your credentials and API keys secret. You are responsible for activity under your
          account and keys. Tell us promptly at <a href={`mailto:${email}`}>{email}</a> if you think
          an account or key has been compromised.
        </p>
        <h2>3. Acceptable use</h2>
        <p>
          You must follow the <a href="/legal/acceptable-use">acceptable use policy</a>. We may
          suspend sending from an account that breaks it or that puts our infrastructure or other
          customers at risk, for example through high bounce or complaint rates.
        </p>
        <h2>4. Plans, limits and fees</h2>
        <p>
          Each plan has sending limits described on the <a href="/pricing">pricing page</a>. Fees
          for paid plans, billing periods and refunds will be set out here before paid plans open.
          [Billing terms.]
        </p>
        <h2>5. Your content</h2>
        <p>
          You keep all rights to the content you send. You give us the rights we need to process and
          deliver it and to show it to you in logs. Our handling of personal data is described in
          the <a href="/legal/privacy">privacy policy</a>.
        </p>
        <h2>6. Availability</h2>
        <p>
          We work to keep DdotsMail available but do not promise uninterrupted service. [Service
          level commitments, if any.]
        </p>
        <h2>7. Disclaimers and liability</h2>
        <p>[Disclaimer of warranties and limitation of liability, to be drafted by counsel.]</p>
        <h2>8. Ending the agreement</h2>
        <p>
          You can close your account at any time. We may end or suspend the service for a breach of
          these terms. [Notice periods and data export.]
        </p>
        <h2>9. Governing law</h2>
        <p>[Governing law and courts.]</p>
        <h2>10. Changes</h2>
        <p>We will post changes on this page and notify account owners of material changes.</p>
      </div>
    </SitePage>
  );
}
