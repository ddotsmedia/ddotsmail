/** Canonical origin, page metadata (canonical, Open Graph, Twitter) and JSON-LD for the public site. */
import type { Metadata } from 'next';
import { siteLinks } from './site';

/** The one canonical host for the public site: the bare domain, never app./www./admin. */
export function siteOrigin(env = process.env.BASE_DOMAIN): string {
  return `https://${siteLinks(null, env).base}`;
}

export const SITE_NAME = 'DdotsMail';
export const ORG_NAME = 'Ddotsmedia';
export const TAGLINE = 'Transactional email API and SMTP relay for developers';

/** Hosts that also serve the dashboard app but must not serve marketing pages. */
export function isAliasHost(host: string | null | undefined): boolean {
  return /^(app|www|admin)\.[a-z0-9.-]+\.[a-z]{2,63}$/i.test((host ?? '').split(':')[0] ?? '');
}

export function pageMetadata({
  path,
  title,
  description,
  absoluteTitle = false,
}: {
  path: string;
  title: string;
  description: string;
  /** true: use the title as is (no " · DdotsMail" suffix). */
  absoluteTitle?: boolean;
}): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} · ${SITE_NAME}`;
  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en_US',
      url: path,
      title: fullTitle,
      description,
    },
    twitter: { card: 'summary_large_image', title: fullTitle, description },
  };
}

type Json = Record<string, unknown>;

export function organizationLd(origin = siteOrigin()): Json {
  return {
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: ORG_NAME,
    url: origin,
    logo: `${origin}/logo.png`,
    brand: { '@type': 'Brand', name: SITE_NAME },
    sameAs: ['https://github.com/ddotsmedia'],
  };
}

export function websiteLd(origin = siteOrigin()): Json {
  return {
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    name: SITE_NAME,
    url: origin,
    publisher: { '@id': `${origin}/#organization` },
    inLanguage: 'en',
  };
}

export function softwareLd(origin = siteOrigin()): Json {
  return {
    '@type': 'SoftwareApplication',
    '@id': `${origin}/#software`,
    name: SITE_NAME,
    url: origin,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Any',
    description:
      'Transactional email API and SMTP relay: send from your own verified domain, with templates, message logs, webhooks, team roles and an audit log.',
    publisher: { '@id': `${origin}/#organization` },
    offers: {
      '@type': 'Offer',
      name: 'Free',
      price: '0',
      priceCurrency: 'USD',
      description: '3,000 emails a month, 100 a day, every feature included.',
      url: `${origin}/pricing`,
    },
  };
}

export function faqLd(items: [string, string][]): Json {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };
}

export function breadcrumbLd(trail: { name: string; path: string }[], origin = siteOrigin()): Json {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: t.name,
      item: `${origin}${t.path === '/' ? '' : t.path}`,
    })),
  };
}

/** One JSON-LD document with a @graph; "<" is escaped so the payload cannot close the script tag. */
export function ldJson(nodes: Json[]): string {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(
    /</g,
    '\\u003c',
  );
}
