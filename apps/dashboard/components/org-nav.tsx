const TABS = [
  ['', 'Projects'],
  ['/usage', 'Plan and usage'],
  ['/suppressions', 'Suppressions'],
  ['/members', 'Members'],
  ['/audit-log', 'Audit log'],
] as const;

/** Tabs for the organization pages. */
export function OrgNav({ orgId, current }: { orgId: string; current: string }) {
  return (
    <p className="tabs" aria-label="Organization">
      {TABS.map(([path, label]) =>
        path === current ? (
          <strong key={path}>{label}</strong>
        ) : (
          <a key={path} href={`/orgs/${orgId}${path}`}>
            {label}
          </a>
        ),
      )}
    </p>
  );
}
