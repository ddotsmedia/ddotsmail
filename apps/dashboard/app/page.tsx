import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { siteLinks } from '../lib/site';
import s from './landing.module.css';

export const metadata: Metadata = {
  title: 'DdotsMail · Email API and SMTP for developers',
  description:
    'Send transactional email from your app with a simple REST API or SMTP. Verified domains, templates, message logs and webhooks. Built by Ddotsmedia.',
};

const features = [
  {
    tag: 'API',
    title: 'Send API',
    body: 'One POST to /v1/emails. Idempotency keys, scheduled delivery and a 202 the moment the message is queued.',
  },
  {
    tag: 'SMTP',
    title: 'SMTP relay',
    body: 'Already speak SMTP? Point your app at our gateway on 587 (STARTTLS) or 465 (TLS) with per-environment credentials.',
  },
  {
    tag: 'DNS',
    title: 'Verified domains',
    body: 'Add your domain, add the SPF, DKIM and return-path records we show you, and we keep re-checking them for you.',
  },
  {
    tag: 'TPL',
    title: 'Templates',
    body: 'Keep subjects and bodies in versioned templates with variables, so copy changes never need a deploy.',
  },
  {
    tag: 'LOG',
    title: 'Message logs',
    body: 'Every message gets a timeline: queued, sent, delivered, bounced, complained. Search it in the dashboard or the API.',
  },
  {
    tag: 'HOOK',
    title: 'Webhooks',
    body: 'Signed event deliveries to your endpoint with retries, so your app knows about bounces and complaints right away.',
  },
];

export default async function Landing() {
  const links = siteLinks((await headers()).get('host'), process.env.BASE_DOMAIN);
  const signedIn = (await cookies()).getAll().some((c) => c.name.endsWith('session_token'));
  const year = new Date().getFullYear();

  return (
    <div className={s.page}>
      <header className={s.header}>
        <div className={s.wrap}>
          <a href="/" className={s.brand} aria-label="DdotsMail home">
            <span className={s.mark} aria-hidden="true">
              @
            </span>
            DdotsMail
          </a>
          <nav className={s.links} aria-label="Main">
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
            <a href={links.docs}>Docs</a>
          </nav>
          <div className={s.actions}>
            {signedIn ? (
              <a className={s.btnPrimary} href="/orgs">
                Open dashboard
              </a>
            ) : (
              <>
                <a className={s.btnGhost} href="/sign-in">
                  Sign in
                </a>
                <a className={s.btnPrimary} href="/sign-in?mode=sign-up">
                  Create account
                </a>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className={s.hero}>
          <div className={`${s.wrap} ${s.heroGrid}`}>
            <div>
              <p className={s.eyebrow}>Email infrastructure by Ddotsmedia</p>
              <h1 className={s.title}>
                Email that just <em>arrives</em>.
              </h1>
              <p className={s.lede}>
                DdotsMail is the email API for developers. Send transactional email from any stack
                with a clean REST API or plain SMTP, on your own verified domain, and see exactly
                what happened to every message.
              </p>
              <div className={s.ctaRow}>
                <a className={s.btnPrimaryLg} href={signedIn ? '/orgs' : '/sign-in?mode=sign-up'}>
                  {signedIn ? 'Open dashboard' : 'Start sending free'}
                </a>
                <a className={s.btnGhostLg} href={links.docs}>
                  Read the docs
                </a>
              </div>
              <p className={s.note}>3,000 emails a month free. No card needed.</p>
            </div>

            <figure className={s.code} aria-label="Example request">
              <div className={s.codeBar}>
                <span className={s.dot} />
                <span className={s.dot} />
                <span className={s.dot} />
                <span className={s.codeName}>send.sh</span>
              </div>
              <pre>
                <code>
                  <span className={s.c}># Send your first email</span>
                  {'\n'}curl -X POST {links.api}/v1/emails \{'\n'}
                  {'  '}-H{' '}
                  <span className={s.str}>&quot;Authorization: Bearer $DDOTMAIL_KEY&quot;</span> \
                  {'\n'}
                  {'  '}-H <span className={s.str}>&quot;Content-Type: application/json&quot;</span>{' '}
                  \{'\n'}
                  {'  '}-d <span className={s.str}>&apos;{'{'}</span>
                  {'\n'}
                  {'    '}
                  <span className={s.key}>&quot;from&quot;</span>:{' '}
                  <span className={s.str}>&quot;Acme &lt;hello@acme.dev&gt;&quot;</span>,{'\n'}
                  {'    '}
                  <span className={s.key}>&quot;to&quot;</span>: [
                  <span className={s.str}>&quot;you@example.com&quot;</span>],{'\n'}
                  {'    '}
                  <span className={s.key}>&quot;subject&quot;</span>:{' '}
                  <span className={s.str}>&quot;Welcome aboard&quot;</span>,{'\n'}
                  {'    '}
                  <span className={s.key}>&quot;html&quot;</span>:{' '}
                  <span className={s.str}>&quot;&lt;p&gt;It works.&lt;/p&gt;&quot;</span>
                  {'\n'}
                  {'  '}
                  <span className={s.str}>{'}'}&apos;</span>
                  {'\n\n'}
                  <span className={s.c}># 202 Accepted</span>
                  {'\n'}
                  {'{ '}
                  <span className={s.key}>&quot;id&quot;</span>:{' '}
                  <span className={s.str}>&quot;msg_01J…&quot;</span>
                  {' }'}
                </code>
              </pre>
            </figure>
          </div>
        </section>

        <section id="features" className={s.section}>
          <div className={s.wrap}>
            <p className={s.eyebrow}>What you get</p>
            <h2 className={s.h2}>Everything a sending pipeline needs, nothing it doesn&apos;t.</h2>
            <div className={s.grid}>
              {features.map((f) => (
                <article key={f.title} className={s.card}>
                  <span className={s.tag}>{f.tag}</span>
                  <h3>{f.title}</h3>
                  <p>{f.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={`${s.section} ${s.alt}`}>
          <div className={`${s.wrap} ${s.steps}`}>
            <div>
              <p className={s.eyebrow}>Three steps</p>
              <h2 className={s.h2}>From sign up to inbox in minutes.</h2>
            </div>
            <ol className={s.stepList}>
              <li>
                <strong>Create a project.</strong> Every project gets a development sandbox and a
                production environment, each with its own keys.
              </li>
              <li>
                <strong>Verify your domain.</strong> Add the DNS records we show you. Until then,
                test freely in the sandbox.
              </li>
              <li>
                <strong>Send.</strong> Use the API or SMTP at <code>{links.smtp}</code>, then watch
                each message in the logs.
              </li>
            </ol>
          </div>
        </section>

        <section id="pricing" className={s.section}>
          <div className={s.wrap}>
            <p className={s.eyebrow}>Pricing</p>
            <h2 className={s.h2}>Start free. Grow when you need to.</h2>
            <div className={s.plans}>
              <article className={`${s.plan} ${s.planFeatured}`}>
                <h3>Free</h3>
                <p className={s.price}>
                  $0<span>/month</span>
                </p>
                <ul>
                  <li>3,000 emails a month</li>
                  <li>100 emails a day</li>
                  <li>API, SMTP, templates and webhooks</li>
                  <li>Message logs</li>
                </ul>
                <a className={s.btnPrimary} href="/sign-in?mode=sign-up">
                  Create account
                </a>
              </article>
              <article className={s.plan}>
                <h3>Pro</h3>
                <p className={s.price}>
                  Soon<span> · higher volume</span>
                </p>
                <ul>
                  <li>Everything in Free</li>
                  <li>Higher monthly and daily limits</li>
                  <li>For growing production apps</li>
                </ul>
                <a className={s.btnGhost} href="/sign-in?mode=sign-up">
                  Start on Free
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
                  <li>Set up with the Ddotsmedia team</li>
                </ul>
                <a className={s.btnGhost} href="/sign-in?mode=sign-up">
                  Start on Free
                </a>
              </article>
            </div>
          </div>
        </section>

        <section className={s.cta}>
          <div className={s.wrap}>
            <h2>Ready to send your first email?</h2>
            <p>Create a free account and send from the sandbox in under five minutes.</p>
            <div className={s.ctaRow}>
              <a className={s.btnLight} href={signedIn ? '/orgs' : '/sign-in?mode=sign-up'}>
                {signedIn ? 'Open dashboard' : 'Create free account'}
              </a>
              <a className={s.btnOutlineLight} href={`${links.docs}/quickstart.html`}>
                Quickstart guide
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={`${s.wrap} ${s.footGrid}`}>
          <div>
            <a href="/" className={s.brand}>
              <span className={s.mark} aria-hidden="true">
                @
              </span>
              DdotsMail
            </a>
            <p>Email API and SMTP relay, built and run by Ddotsmedia.</p>
          </div>
          <div>
            <h4>Product</h4>
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
            <a href="/sign-in">Sign in</a>
          </div>
          <div>
            <h4>Developers</h4>
            <a href={links.docs}>Documentation</a>
            <a href={`${links.docs}/quickstart.html`}>Quickstart</a>
            <a href={`${links.docs}/smtp.html`}>SMTP</a>
            <a href={`${links.docs}/webhooks.html`}>Webhooks</a>
          </div>
        </div>
        <div className={`${s.wrap} ${s.legal}`}>© {year} Ddotsmedia. All rights reserved.</div>
      </footer>
    </div>
  );
}
