'use client';
import { use } from 'react';
import { useApi } from '../../../../../lib/use-api';
import { OrgNav } from '../../../../../components/org-nav';

type Plan = {
  plan: { code: string; name: string; source: string };
  included_emails: number;
  daily_emails: number | null;
  period_start: string;
  period_end: string;
  used_this_period: number;
  used_today: number;
  suspended: boolean;
  suspension_reason: string | null;
};
type Usage = { data: { key: string; quantity: number }[] };

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="meter">
      <div>
        <strong>{label}</strong>{' '}
        <span>
          {used.toLocaleString('en')} {limit ? `of ${limit.toLocaleString('en')}` : '(no cap)'}
        </span>
      </div>
      {limit !== null && (
        <div
          className="bar"
          role="progressbar"
          aria-label={label}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span style={{ width: `${pct}%` }} className={pct >= 90 ? 'hot' : undefined} />
        </div>
      )}
    </div>
  );
}

export default function UsagePage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params);
  const plan = useApi<{ data: Plan }>(`/v1/orgs/${orgId}/plan`);
  const byDay = useApi<Usage>(`/v1/orgs/${orgId}/usage?group_by=day`);
  const byMetric = useApi<Usage>(`/v1/orgs/${orgId}/usage?group_by=metric`);
  const p = plan.data?.data;
  const days = byDay.data?.data ?? [];
  const max = Math.max(1, ...days.map((d) => d.quantity));

  return (
    <>
      <h1>Plan and usage</h1>
      <OrgNav orgId={orgId} current="/usage" />
      {(plan.error || byDay.error) && <p className="error">{plan.error ?? byDay.error}</p>}
      {p?.suspended && (
        <p className="error" role="alert">
          Sending is paused for this organization
          {p.suspension_reason ? `: ${p.suspension_reason}` : ''}. Contact support to resolve it.
        </p>
      )}
      {p && (
        <section>
          <h2>{p.plan.name} plan</h2>
          <p>
            <small>
              Current period {p.period_start.slice(0, 10)} to {p.period_end.slice(0, 10)} (UTC).
              Sandbox sends do not count.
            </small>
          </p>
          <Meter label="This period" used={p.used_this_period} limit={p.included_emails} />
          <Meter label="Today" used={p.used_today} limit={p.daily_emails} />
          {p.plan.code === 'free' && (
            <p>
              <small>
                Need more? See <a href="/pricing">plans</a> or <a href="/contact">contact us</a>.
              </small>
            </p>
          )}
        </section>
      )}
      <section>
        <h2>Last 30 days</h2>
        {days.length === 0 && <p>No usage recorded yet. Usage updates every few minutes.</p>}
        <div className="chart" aria-label="Emails per day">
          {days.map((d) => (
            <div key={d.key} title={`${d.key}: ${d.quantity}`}>
              <span style={{ height: `${Math.max(2, (d.quantity / max) * 100)}%` }} />
            </div>
          ))}
        </div>
        {byMetric.data && byMetric.data.data.length > 0 && (
          <table>
            <tbody>
              {byMetric.data.data.map((m) => (
                <tr key={m.key}>
                  <td>{m.key}</td>
                  <td>{m.quantity.toLocaleString('en')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
