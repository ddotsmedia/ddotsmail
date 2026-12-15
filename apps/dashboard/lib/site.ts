/** Public links for the site. The docs live under the bare domain at /docs (proxied to the docs service). */
export type SiteLinks = { base: string; docs: string; api: string; smtp: string };

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function siteLinks(host: string | null | undefined, fallback = 'ddotsmail.com'): SiteLinks {
  let name = (host ?? '').trim().toLowerCase();
  if (!DOMAIN.test(name)) name = DOMAIN.test(fallback) ? fallback : 'ddotsmail.com';
  const base = name.replace(/^(app|www|admin)\./, '');
  return {
    base,
    docs: `https://${base}/docs`,
    api: `https://api.${base}`,
    smtp: `smtp.${base}`,
  };
}
