/** Public marketing and legal pages. Used by the footer, sitemap and tests. */
export type PublicPage = { path: string; title: string; group: 'product' | 'company' | 'legal' };

export const PUBLIC_PAGES: PublicPage[] = [
  { path: '/', title: 'Home', group: 'product' },
  { path: '/features', title: 'Features', group: 'product' },
  { path: '/pricing', title: 'Pricing', group: 'product' },
  { path: '/tools/dns-check', title: 'DNS checker', group: 'product' },
  { path: '/guides', title: 'Guides', group: 'product' },
  { path: '/changelog', title: 'Changelog', group: 'product' },
  { path: '/status', title: 'Status', group: 'product' },
  { path: '/about', title: 'About', group: 'company' },
  { path: '/contact', title: 'Contact', group: 'company' },
  { path: '/security', title: 'Security', group: 'company' },
  { path: '/legal/privacy', title: 'Privacy policy', group: 'legal' },
  { path: '/legal/terms', title: 'Terms of service', group: 'legal' },
  { path: '/legal/acceptable-use', title: 'Acceptable use', group: 'legal' },
];

/** Contact address: CONTACT_EMAIL when set, else support@<base domain>. */
export function contactEmail(base: string, env = process.env.CONTACT_EMAIL): string {
  const v = (env ?? '').trim();
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? v : `support@${base}`;
}
