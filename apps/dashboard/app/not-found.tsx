import type { Metadata } from 'next';
import { SiteFooter, SiteHeader, SkipLink, siteContext } from '../components/site-chrome';
import s from './landing.module.css';

export const metadata: Metadata = {
  title: 'Page not found · DdotsMail',
  robots: { index: false, follow: true },
};

/** Branded 404 with a way back to the pages people are most likely looking for. */
export default function NotFound() {
  const { links } = siteContext();
  return (
    <div className={s.page}>
      <SkipLink />
      <SiteHeader links={links} />
      <main id="content">
        <section className={s.pageHead}>
          <div className={s.wrap}>
            <p className={s.eyebrow}>Error 404</p>
            <h1 className={s.pageTitle}>We could not find that page.</h1>
            <p className={s.lede}>
              The link may be old or mistyped. These pages will get you back on track.
            </p>
            <div className={s.ctaRow}>
              <a className={s.btnPrimaryLg} href="/">
                Home
              </a>
              <a className={s.btnGhostLg} href={`${links.docs}/quickstart.html`}>
                Quickstart
              </a>
              <a className={s.btnGhostLg} href="/pricing">
                Pricing
              </a>
              <a className={s.btnGhostLg} href="/status">
                Status
              </a>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter links={links} />
    </div>
  );
}
