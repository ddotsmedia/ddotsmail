export const ADMIN_TABS = [
  ['', 'Overview'],
  ['/orgs', 'Organizations'],
  ['/users', 'Users'],
  ['/domains', 'Domains'],
  ['/api-keys', 'API keys'],
  ['/emails', 'Email logs'],
  ['/queue', 'Queue'],
  ['/deliverability', 'Bounces and suppressions'],
  ['/abuse', 'Abuse'],
  ['/webhooks', 'Webhooks'],
  ['/plans', 'Plans'],
  ['/settings', 'Settings'],
  ['/audit', 'Audit log'],
] as const;

/** Index of the tab that owns a pathname such as /admin/orgs/123. */
export function activeTab(pathname: string): number {
  const rest = pathname.replace(/^\/admin/, '');
  let best = 0;
  ADMIN_TABS.forEach(([p], i) => {
    if (p && (rest === p || rest.startsWith(`${p}/`))) best = i;
  });
  return best;
}
