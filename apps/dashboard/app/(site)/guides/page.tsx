import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage } from '../../../components/site-chrome';
import { GUIDES } from '../../../lib/guides';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/guides',
  title: 'Guides',
  description:
    'Quickstarts for curl, Node.js, Python, PHP and SMTP, plus plain-language guides to SPF, DKIM, DMARC and deliverability.',
});
export const revalidate = 3600;

export default function Guides() {
  const groups = ['Quickstarts', 'Email basics'] as const;
  return (
    <SitePage
      path="/guides"
      eyebrow="Guides"
      title="Send your first email, then get it delivered."
      lede="Short, copy-and-paste guides for developers."
    >
      {groups.map((g) => (
        <section key={g} style={{ marginBottom: '3rem' }}>
          <h2 className={s.h2} style={{ marginBottom: '1.25rem' }}>
            {g}
          </h2>
          <div className={s.grid}>
            {GUIDES.filter((x) => x.group === g).map((x) => (
              <article key={x.slug} className={s.card}>
                <h3>
                  <a href={`/guides/${x.slug}`}>{x.title}</a>
                </h3>
                <p>{x.summary}</p>
              </article>
            ))}
          </div>
        </section>
      ))}
    </SitePage>
  );
}
