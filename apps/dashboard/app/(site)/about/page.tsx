import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage } from '../../../components/site-chrome';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/about',
  title: 'About',
  description:
    'DdotsMail is the transactional email API and SMTP relay built and run by Ddotsmedia.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

export default function About() {
  return (
    <SitePage
      path="/about"
      eyebrow="About"
      title="Email infrastructure, built by Ddotsmedia."
      lede="DdotsMail started as the sending platform behind Ddotsmedia’s own products. Now it is open to every developer."
    >
      <div className={s.prose}>
        <h2>Why we built it</h2>
        <p>
          Every app sends email: sign-up confirmations, password resets, receipts and alerts. Those
          messages have to arrive, and when one does not, you need to know why. We wanted a service
          that is simple to integrate, honest about what happened to each message and strict about
          protecting sender reputation.
        </p>
        <h2>What we care about</h2>
        <h3>Delivery you can see</h3>
        <p>
          Every message has a timeline you can open in the dashboard or read through the API, and
          every event can be pushed to your app with a signed webhook.
        </p>
        <h3>Safe by default</h3>
        <p>
          Keys are scoped and shown once, accounts can use two-factor sign-in, and every change is
          written to an audit log. Read more on our <a href="/security">security page</a>.
        </p>
        <h3>A clean sending pool</h3>
        <p>
          We suppress bounced and complaining addresses automatically and watch bounce and complaint
          rates, so careless senders do not hurt everyone else.
        </p>
        <h2>Get in touch</h2>
        <p>
          Questions, feedback or a larger volume to discuss? <a href="/contact">Contact us</a>.
        </p>
      </div>
    </SitePage>
  );
}
