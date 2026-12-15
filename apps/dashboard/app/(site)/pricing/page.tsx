import type { Metadata } from 'next';
import { faqLd, pageMetadata } from '../../../lib/seo';
import { SitePage } from '../../../components/site-chrome';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/pricing',
  title: 'Pricing: transactional email API, free to start',
  description:
    'DdotsMail plans: start free with 3,000 emails a month and every feature included. Paid plans are coming soon.',
});
// Static HTML, cached at the edge for an hour and refreshed in the background.
export const revalidate = 3600;

const yes = '✓';
const rows: [string, string, string, string][] = [
  ['Emails included per month', '3,000', 'Higher (announced at launch)', 'Sized to your volume'],
  ['Daily sending limit', '100', 'No daily cap planned', 'No daily cap planned'],
  ['REST API and SMTP relay', yes, yes, yes],
  ['Verified sending domains', yes, yes, yes],
  ['Templates with versions', yes, yes, yes],
  ['Webhooks with signed deliveries', yes, yes, yes],
  ['Message logs and event timeline', yes, yes, yes],
  ['Suppression list', yes, yes, yes],
  ['Team members and roles', yes, yes, yes],
  ['Audit log', yes, yes, yes],
  ['Support', 'Email', 'Email', 'Set up with the Ddotsmedia team'],
];

const faq: [string, string][] = [
  [
    'Do I need a card to start?',
    'No. The Free plan needs only an account. You can send from the sandbox environment straight away and from production once your domain is verified.',
  ],
  [
    'What counts as an email?',
    'Each recipient of a message counts once. A message to three addresses in to, cc and bcc counts as three emails. Sandbox sends do not count.',
  ],
  [
    'What happens when I reach my limit?',
    'New sends are refused with a clear quota error until the limit resets. Messages already accepted are still delivered.',
  ],
  [
    'When will Pro and Scale be available?',
    'Paid plans are being finalised. Prices will be published on this page before any paid plan opens. Until then everyone starts on Free.',
  ],
  [
    'Can I send marketing email?',
    'DdotsMail is built for transactional email: sign-ups, receipts, password resets and notifications. Bulk marketing to lists you did not collect with consent is not allowed under the acceptable use policy.',
  ],
  [
    'Do you offer dedicated IPs?',
    'Not yet. All accounts send through shared, monitored infrastructure with automatic bounce and complaint handling.',
  ],
];

export default function Pricing() {
  return (
    <SitePage
      path="/pricing"
      ld={[faqLd(faq)]}
      eyebrow="Pricing"
      title="Simple plans that start free."
      lede="Every plan gets the full API, SMTP, templates, webhooks and logs. Plans differ only in how much you send."
    >
      <div className={s.plans}>
        <article className={`${s.plan} ${s.planFeatured}`}>
          <h3>Free</h3>
          <p className={s.price}>
            $0<span>/month</span>
          </p>
          <ul>
            <li>3,000 emails a month</li>
            <li>100 emails a day</li>
            <li>Every feature included</li>
          </ul>
          <a className={s.btnPrimary} href="/sign-in?mode=sign-up">
            Create account
          </a>
        </article>
        <article className={s.plan}>
          <h3>Pro</h3>
          <p className={s.price}>
            Soon<span> · price to be announced</span>
          </p>
          <ul>
            <li>Everything in Free</li>
            <li>Higher monthly volume</li>
            <li>For growing production apps</li>
          </ul>
          <a className={s.btnGhost} href="/contact">
            Get notified
          </a>
        </article>
        <article className={s.plan}>
          <h3>Scale</h3>
          <p className={s.price}>
            Custom<span> · on request</span>
          </p>
          <ul>
            <li>Everything in Pro</li>
            <li>Limits sized to your volume</li>
            <li>Onboarding with our team</li>
          </ul>
          <a className={s.btnGhost} href="/contact">
            Talk to us
          </a>
        </article>
      </div>

      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th scope="col">Compare plans</th>
              <th scope="col">Free</th>
              <th scope="col">Pro</th>
              <th scope="col">Scale</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, ...cells]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {cells.map((c, i) => (
                  <td key={i}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className={s.h2}>Questions</h2>
      <div className={s.faq}>
        {faq.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </SitePage>
  );
}
