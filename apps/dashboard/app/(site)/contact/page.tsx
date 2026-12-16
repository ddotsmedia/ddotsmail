import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage, siteContext } from '../../../components/site-chrome';
import { contactEmail } from '../../../lib/public-pages';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/contact',
  title: 'Contact',
  description: 'Get help with DdotsMail or talk to us about higher sending volumes.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function Contact() {
  const { links } = siteContext();
  const email = contactEmail(links.base);
  return (
    <SitePage
      path="/contact"
      eyebrow="Contact"
      title="Talk to us."
      lede="We read every message. Tell us what you are building and we will get back to you."
    >
      <div className={s.grid}>
        <article className={s.card}>
          <span className={s.tag}>HELP</span>
          <h3>Support</h3>
          <p>
            Problems with sending, domains or your account. Include the message id (msg_…) if you
            have one.
          </p>
          <p style={{ marginTop: '1rem' }}>
            <a href={`mailto:${email}?subject=Support`}>{email}</a>
          </p>
        </article>
        <article className={s.card}>
          <span className={s.tag}>SALES</span>
          <h3>Higher volume</h3>
          <p>
            Planning to send more than the Free plan allows? Tell us your expected monthly volume.
          </p>
          <p style={{ marginTop: '1rem' }}>
            <a href={`mailto:${email}?subject=Higher%20volume`}>{email}</a>
          </p>
        </article>
        <article className={s.card}>
          <span className={s.tag}>SEC</span>
          <h3>Security and abuse</h3>
          <p>Report a vulnerability or email sent through DdotsMail that you did not ask for.</p>
          <p style={{ marginTop: '1rem' }}>
            <a href={`mailto:${email}?subject=Security%20or%20abuse`}>{email}</a>
          </p>
        </article>
      </div>
      <p className={s.note} style={{ marginTop: '2rem' }}>
        Looking for how something works? The <a href={links.docs}>documentation</a> covers the API,
        SMTP, domains and webhooks.
      </p>
    </SitePage>
  );
}
