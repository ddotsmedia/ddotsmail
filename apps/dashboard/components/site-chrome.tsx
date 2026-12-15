import type { ReactNode } from 'react';
import { siteLinks, type SiteLinks } from '../lib/site';
import { PUBLIC_PAGES } from '../lib/public-pages';
import { breadcrumbLd, ldJson, organizationLd, websiteLd } from '../lib/seo';
import s from '../app/landing.module.css';

/**
 * Links for the public site. They come from BASE_DOMAIN, not from the request, so marketing pages
 * render the same on every host and can be served as static, cacheable HTML.
 */
export function siteContext(): { links: SiteLinks } {
  return { links: siteLinks(null, process.env.BASE_DOMAIN) };
}

/** Structured data for a page: Organization and WebSite everywhere, plus page-specific nodes. */
export function JsonLd({ nodes = [] }: { nodes?: Record<string, unknown>[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: ldJson([organizationLd(), websiteLd(), ...nodes]) }}
    />
  );
}

/** Keyboard users jump past the header straight to the page content. */
export function SkipLink() {
  return (
    <a className={s.skip} href="#content">
      Skip to content
    </a>
  );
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

export function SiteHeader({ links }: { links: SiteLinks }) {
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
          <a className={s.btnGhost} href="/sign-in">
            Sign in
          </a>
          <a className={s.btnPrimary} href="/sign-in?mode=sign-up">
            Create account
          </a>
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
export function SitePage({
  path,
  eyebrow,
  title,
  lede,
  ld = [],
  children,
}: {
  /** Path of this page, for the breadcrumb trail in structured data. */
  path: string;
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  /** Extra JSON-LD nodes for this page. */
  ld?: Record<string, unknown>[];
  children: ReactNode;
}) {
  const { links } = siteContext();
  const name = PUBLIC_PAGES.find((p) => p.path === path)?.title ?? eyebrow ?? title;
  const crumbs = [{ name: 'Home', path: '/' }];
  if (path.startsWith('/legal/')) crumbs.push({ name: 'Legal', path: '/legal/terms' });
  crumbs.push({ name, path });
  return (
    <div className={s.page}>
      <JsonLd nodes={[breadcrumbLd(crumbs), ...ld]} />
      <SkipLink />
      <SiteHeader links={links} />
      <main id="content">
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
