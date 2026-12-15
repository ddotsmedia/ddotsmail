/** Public links for the landing page, derived from the host the page was requested on. */
export type SiteLinks = { base: string; docs: string; api: string; smtp: string };

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function siteLinks(host: string | null | undefined, fallback = 'ddotsmail.com'): SiteLinks {
  let name = (host ?? '').trim().toLowerCase();
  if (!DOMAIN.test(name)) name = DOMAIN.test(fallback) ? fallback : 'ddotsmail.com';
  const base = name.replace(/^(app|www|admin)\./, '');
  return {
    base,
    docs: `https://docs.${base}`,
    api: `https://api.${base}`,
    smtp: `smtp.${base}`,
  };
}
