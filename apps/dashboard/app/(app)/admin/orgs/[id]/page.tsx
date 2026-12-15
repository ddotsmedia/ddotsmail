'use client';
import { use, useState, type FormEvent } from 'react';
import { useApi } from '../../../../../lib/use-api';
import {
  Badge,
  ReasonButton,
  TypedConfirm,
  fmtDate,
  fmtNum,
  useAction,
} from '../../../../../components/admin/ui';

type Detail = {
  org: {
    id: string;
    name: string;
    slug: string;
    status: string;
    billingEmail: string | null;
    suspendedAt: string | null;
    suspensionReason: string | null;
    warmupExempt: boolean;
    planOverrideId: string | null;
    limitOverrides: { monthly_emails?: number; daily_emails?: number | null };
    deletedAt: string | null;
    createdAt: string;
  };
  plan: {
    code: string;
    source: string;
    includedEmails: number;
    dailyEmails: number | null;
    limitsOverridden: boolean;
    periodEnd: string;
    usedThisPeriod: number;
    usedToday: number;
  };
  members: { userId: string; email: string; role: string }[];
  projects: { id: string; name: string; slug: string; deletedAt: string | null }[];
  domains: { id: string; name: string; status: string }[];
  flags: {
    id: string;
    kind: string;
    level: string;
    state: string;
    value: number;
    createdAt: string;
  }[];
};
type Plan = { code: string; name: string };

export default function AdminOrg({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const base = `/v1/admin/orgs/${id}`;
  const d = useApi<{ data: Detail }>(base);
  const plans = useApi<{ data: Plan[] }>('/v1/admin/plans');
  const act = useAction(d.reload);
  const x = d.data?.data;
  if (d.error) return <p className="error">{d.error}</p>;
  if (!x) return <p className="muted">Loading…</p>;
  const { org, plan } = x;

  return (
    <>
      <h1>
        {org.name} <Badge value={org.deletedAt ? 'deleted' : org.status} />
      </h1>
      <p className="muted">
        {org.slug} · created {fmtDate(org.createdAt)} · id {org.id}
      </p>
      {act.error}
      {org.suspendedAt && (
        <p className="error">
          Suspended {fmtDate(org.suspendedAt)}: {org.suspensionReason ?? 'no reason'}
        </p>
      )}
      <section>
        <h2>Actions</h2>
        <div className="row">
          {org.deletedAt ? (
            <button onClick={() => void act.run(`${base}/restore`, 'POST')}>
              Restore (comes back suspended)
            </button>
          ) : org.status === 'suspended' ? (
            <button onClick={() => void act.run(`${base}/unsuspend`, 'POST')}>
              Unsuspend and resolve flags
            </button>
          ) : (
            <ReasonButton
              label="Suspend sending"
              danger
              onSubmit={(reason) => void act.run(`${base}/suspend`, 'POST', { reason })}
            />
          )}
          <a href={`/admin/emails?org=${org.id}`}>Email logs</a>
          <a href={`/admin/api-keys?org=${org.id}`}>API keys</a>
          <a href={`/admin/audit?org=${org.id}`}>Audit log</a>
        </div>
        {!org.deletedAt && (
          <div style={{ marginTop: '1rem' }}>
            <TypedConfirm
              label="Delete organization"
              expect={org.slug}
              onConfirm={(confirm) => void act.run(`${base}/delete`, 'POST', { confirm })}
            >
              <p>
                The organization disappears for its members, sending stops, every API key and SMTP
                credential is revoked and webhooks are disabled. Data is kept and the organization
                can be restored, but revoked keys stay revoked.
              </p>
            </TypedConfirm>
          </div>
        )}
      </section>
      <section>
        <h2>Plan and limits</h2>
        <p>
          Plan <strong>{plan.code}</strong> <span className="muted">({plan.source})</span>
          {plan.limitsOverridden && <span className="badge warn">limits overridden</span>}
          {org.warmupExempt && <span className="badge">warm-up exempt</span>}
        </p>
        <p>
          This period: {fmtNum(plan.usedThisPeriod)} of {fmtNum(plan.includedEmails)} (resets{' '}
          {fmtDate(plan.periodEnd)}). Today: {fmtNum(plan.usedToday)} of {fmtNum(plan.dailyEmails)}.
        </p>
        <LimitsForm
          key={JSON.stringify(org.limitOverrides) + org.warmupExempt + org.planOverrideId}
          org={org}
          planCode={plan.source === 'override' ? plan.code : ''}
          plans={plans.data?.data ?? []}
          onSave={(body) => void act.run(`${base}/limits`, 'PATCH', body)}
        />
      </section>
      <section>
        <h2>Members</h2>
        <table>
          <tbody>
            {x.members.map((m) => (
              <tr key={m.userId}>
                <td>
                  <a href={`/admin/users/${m.userId}`}>{m.email}</a>
                </td>
                <td>{m.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>Projects and domains</h2>
        <p>
          {x.projects.map((p) => `${p.name}${p.deletedAt ? ' (deleted)' : ''}`).join(', ') ||
            'No projects'}
        </p>
        <table>
          <tbody>
            {x.domains.map((dm) => (
              <tr key={dm.id}>
                <td>{dm.name}</td>
                <td>
                  <Badge value={dm.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>Abuse flags</h2>
        {x.flags.length === 0 && <p className="muted">None.</p>}
        <table>
          <tbody>
            {x.flags.map((f) => (
              <tr key={f.id}>
                <td>{f.kind.replace(/_/g, ' ')}</td>
                <td>
                  <Badge value={f.level} />
                </td>
                <td>{f.kind === 'manual' ? '-' : `${(f.value * 100).toFixed(2)}%`}</td>
                <td>
                  <Badge value={f.state} />
                </td>
                <td>{fmtDate(f.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function LimitsForm({
  org,
  planCode,
  plans,
  onSave,
}: {
  org: Detail['org'];
  planCode: string;
  plans: Plan[];
  onSave: (body: Record<string, unknown>) => void;
}) {
  const o = org.limitOverrides;
  const [exempt, setExempt] = useState(org.warmupExempt);
  const [plan, setPlan] = useState(planCode);
  const [monthly, setMonthly] = useState(
    o.monthly_emails === undefined ? '' : String(o.monthly_emails),
  );
  const [daily, setDaily] = useState(
    o.daily_emails === undefined
      ? ''
      : o.daily_emails === null
        ? 'unlimited'
        : String(o.daily_emails),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const num = (v: string) => (v.trim() === '' ? 'plan' : Number(v));
    onSave({
      warmup_exempt: exempt,
      plan_code: plan || null,
      monthly_emails: num(monthly),
      daily_emails: daily.trim() === 'unlimited' ? 'unlimited' : num(daily),
    });
  }
  return (
    <form onSubmit={submit}>
      <p>
        <label>
          <input type="checkbox" checked={exempt} onChange={(e) => setExempt(e.target.checked)} />{' '}
          Lift new-account warm-up caps
        </label>
      </p>
      <p>
        <label>
          Plan override{' '}
          <select value={plan} onChange={(e) => setPlan(e.target.value)}>
            <option value="">none (subscription or free)</option>
            {plans.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </p>
      <p>
        <label>
          Monthly emails{' '}
          <input
            value={monthly}
            placeholder="plan default"
            onChange={(e) => setMonthly(e.target.value)}
            size={12}
          />
        </label>{' '}
        <label>
          Daily emails{' '}
          <input
            value={daily}
            placeholder="plan default"
            onChange={(e) => setDaily(e.target.value)}
            size={12}
          />
        </label>{' '}
        <small className="muted">Empty = plan default. Daily also accepts “unlimited”.</small>
      </p>
      <button type="submit">Save limits</button>
    </form>
  );
}
