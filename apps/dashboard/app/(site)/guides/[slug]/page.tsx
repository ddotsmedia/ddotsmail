import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../lib/seo';
import { SitePage, siteContext } from '../../../../components/site-chrome';
import { GUIDES, guideBySlug } from '../../../../lib/guides';
import s from '../../../landing.module.css';

export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const g = guideBySlug((await params).slug);
  if (!g) return {};
  return pageMetadata({ path: `/guides/${g.slug}`, title: g.title, description: g.summary });
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const g = guideBySlug((await params).slug);
  if (!g) notFound();
  const { links } = siteContext();
  return (
    <SitePage path={`/guides/${g.slug}`} eyebrow={g.group} title={g.title} lede={g.summary}>
      <div className={s.prose}>
        {g.blocks(links.api, links.smtp).map((b, i) => {
          if (b.t === 'p') return <p key={i}>{b.text}</p>;
          if (b.t === 'h') return <h2 key={i}>{b.text}</h2>;
          if (b.t === 'ul')
            return (
              <ul key={i}>
                {b.items.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            );
          return (
            <figure key={i} className={s.code} style={{ transform: 'none', margin: '1.25rem 0' }}>
              <div className={s.codeBar}>
                <span className={s.codeName}>{b.name}</span>
              </div>
              <pre>
                <code>{b.text}</code>
              </pre>
            </figure>
          );
        })}
        <p>
          <a href="/guides">All guides</a>
        </p>
      </div>
    </SitePage>
  );
}
