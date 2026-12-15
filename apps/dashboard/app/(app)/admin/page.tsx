'use client';
import { useApi } from '../../../lib/use-api';
import { fmtNum } from '../../../components/admin/ui';

type Stats = {
  users: number;
  signups7d: number;
  organizations: number;
  suspendedOrganizations: number;
  verifiedDomains: number;
  activeApiKeys: number;
  openAbuseFlags: number;
  recipientsToday: number;
  recipients7d: number;
  bounced7d: number;
  complained7d: number;
  daily: { day: string; n: number }[];
};

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(2)}%` : '-');

export default function AdminOverview() {
  const { data, error } = useApi<{ data: Stats }>('/v1/admin/stats');
  const s = data?.data;
  const max = Math.max(1, ...(s?.daily.map((d) => d.n) ?? [1]));
  return (
    <>
      <h1>Overview</h1>
      {error && <p className="error">{error}</p>}
      {s && (
        <>
          <div className="stats">
            <Stat label="Users" value={s.users} hint={`${s.signups7d} new in 7 days`} />
            <Stat
              label="Organizations"
              value={s.organizations}
              hint={`${s.suspendedOrganizations} suspended`}
              href="/admin/orgs"
            />
            <Stat label="Open abuse flags" value={s.openAbuseFlags} href="/admin/abuse" />
            <Stat label="Verified domains" value={s.verifiedDomains} href="/admin/domains" />
            <Stat label="Active API keys" value={s.activeApiKeys} href="/admin/api-keys" />
            <Stat label="Recipients today" value={s.recipientsToday} />
            <Stat label="Recipients 7 days" value={s.recipients7d} />
            <Stat
              label="Bounce rate 7 days"
              text={pct(s.bounced7d, s.recipients7d)}
              hint={`${s.bounced7d} bounces`}
            />
            <Stat
              label="Complaint rate 7 days"
              text={pct(s.complained7d, s.recipients7d)}
              hint={`${s.complained7d} complaints`}
            />
          </div>
          <section>
            <h2>Recipients per day (14 days)</h2>
            <div className="chart" role="img" aria-label="Recipients per day">
              {s.daily.map((d) => (
                <div key={d.day} title={`${d.day}: ${d.n}`}>
                  <span style={{ height: `${(d.n / max) * 100}%` }} />
                </div>
              ))}
            </div>
            <p className="muted">
              {s.daily[0]?.day} to {s.daily[s.daily.length - 1]?.day}, peak {fmtNum(max)}
            </p>
          </section>
        </>
      )}
    </>
  );
}

function Stat(p: { label: string; value?: number; text?: string; hint?: string; href?: string }) {
  const body = (
    <>
      <span className="muted">{p.label}</span>
      <strong>{p.text ?? fmtNum(p.value)}</strong>
      {p.hint && <small className="muted">{p.hint}</small>}
    </>
  );
  return <div className="stat">{p.href ? <a href={p.href}>{body}</a> : body}</div>;
}
