import type { ReactNode } from 'react';
import { cookies, headers } from 'next/headers';
import { siteLinks, type SiteLinks } from '../lib/site';
import { PUBLIC_PAGES } from '../lib/public-pages';
import s from '../app/landing.module.css';

export async function siteContext(): Promise<{ links: SiteLinks; signedIn: boolean }> {
  const links = siteLinks((await headers()).get('host'), process.env.BASE_DOMAIN);
  const signedIn = (await cookies()).getAll().some((c) => c.name.endsWith('session_token'));
  return { links, signedIn };
}

function Brand() {
  return (
    <a href="/" className={s.brand} aria-label="DdotsMail home">
      <span className={s.mark} aria-hidden="true">
        @
      </span>
      DdotsMail
    </a>
  );
}

export function SiteHeader({ links, signedIn }: { links: SiteLinks; signedIn: boolean }) {
  return (
    <header className={s.header}>
      <div className={s.wrap}>
        <Brand />
        <nav className={s.links} aria-label="Main">
          <a href="/features">Features</a>
          <a href="/pricing">Pricing</a>
          <a href={links.docs}>Docs</a>
          <a href="/changelog">Changelog</a>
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
  );
}

function FootCol({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4>{title}</h4>
      {children}
    </div>
  );
}

const pagesIn = (group: string) =>
  PUBLIC_PAGES.filter((p) => p.group === group && p.path !== '/').map((p) => (
    <a key={p.path} href={p.path}>
      {p.title}
    </a>
  ));

export function SiteFooter({ links }: { links: SiteLinks }) {
  return (
    <footer className={s.footer}>
      <div className={`${s.wrap} ${s.footGrid}`}>
        <div>
          <Brand />
          <p>Email API and SMTP relay, built and run by Ddotsmedia.</p>
        </div>
        <FootCol title="Product">{pagesIn('product')}</FootCol>
        <FootCol title="Developers">
          <a href={links.docs}>Documentation</a>
          <a href={`${links.docs}/quickstart.html`}>Quickstart</a>
          <a href={`${links.docs}/reference.html`}>API reference</a>
          <a href={`${links.docs}/smtp.html`}>SMTP</a>
          <a href={`${links.docs}/webhooks.html`}>Webhooks</a>
        </FootCol>
        <FootCol title="Company">{pagesIn('company')}</FootCol>
        <FootCol title="Legal">{pagesIn('legal')}</FootCol>
      </div>
      <div className={`${s.wrap} ${s.legal}`}>
        © {new Date().getFullYear()} Ddotsmedia. All rights reserved.
      </div>
    </footer>
  );
}

/** Shared shell for public pages that are not the landing page. */
export async function SitePage({
  eyebrow,
  title,
  lede,
  children,
}: {
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  children: ReactNode;
}) {
  const { links, signedIn } = await siteContext();
  return (
    <div className={s.page}>
      <SiteHeader links={links} signedIn={signedIn} />
      <main>
        <section className={s.pageHead}>
          <div className={s.wrap}>
            {eyebrow && <p className={s.eyebrow}>{eyebrow}</p>}
            <h1 className={s.pageTitle}>{title}</h1>
            {lede && <p className={s.lede}>{lede}</p>}
          </div>
        </section>
        <div className={`${s.wrap} ${s.pageBody}`}>{children}</div>
      </main>
      <SiteFooter links={links} />
    </div>
  );
}
