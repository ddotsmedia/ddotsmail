import type { Metadata } from 'next';
import { pageMetadata } from '../../../../lib/seo';
import { SitePage } from '../../../../components/site-chrome';
import { DnsCheckForm } from './form';
import s from '../../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/tools/dns-check',
  title: 'Free SPF, DKIM and DMARC checker',
  description:
    'Check any domain’s SPF, DKIM, DMARC and MX records. Read-only DNS lookups, no sign-up.',
});
export const revalidate = 3600;

export default function DnsCheck() {
  return (
    <SitePage
      path="/tools/dns-check"
      eyebrow="Free tool"
      title="Check your email DNS records."
      lede="Look up SPF, DMARC, MX and, with a selector, DKIM for any domain. We only read public DNS and store nothing."
    >
      <div className={s.prose}>
        <DnsCheckForm />
        <p>
          New to these records? Read{' '}
          <a href="/guides/email-authentication">SPF, DKIM and DMARC explained</a>.
        </p>
      </div>
    </SitePage>
  );
}
