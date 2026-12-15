'use client';
import { useState, type FormEvent } from 'react';
import { useApi } from '../../../../lib/use-api';
import { fmtNum, useAction } from '../../../../components/admin/ui';

type Plan = {
  id: string;
  code: string;
  name: string;
  monthlyPriceMinor: number;
  currency: string;
  includedEmails: number;
  limits: { daily_emails?: number };
  active: boolean;
  subscribers: number;
  overrides: number;
};

const money = (minor: number, cur: string) => `${(minor / 100).toFixed(2)} ${cur}`;

export default function AdminPlans() {
  const plans = useApi<{ data: Plan[] }>('/v1/admin/plans');
  const act = useAction(plans.reload);
  return (
    <>
      <h1>Plans and pricing</h1>
      <p className="muted">
        Changes apply to new usage checks immediately. The public pricing page text is separate and
        still says paid prices are to be announced; the catalogue is available at
        /v1/platform/plans.
      </p>
      {act.error}
      {(plans.data?.data ?? []).map((p) => (
        <PlanForm
          key={`${p.id}-${p.monthlyPriceMinor}-${p.includedEmails}-${p.active}-${p.name}`}
          plan={p}
          onSave={(b) => void act.run(`/v1/admin/plans/${p.id}`, 'PATCH', b)}
        />
      ))}
      <NewPlan onCreate={(b) => act.run('/v1/admin/plans', 'POST', b)} />
    </>
  );
}

function PlanForm({ plan, onSave }: { plan: Plan; onSave: (b: Record<string, unknown>) => void }) {
  const [name, setName] = useState(plan.name);
  const [price, setPrice] = useState((plan.monthlyPriceMinor / 100).toFixed(2));
  const [currency, setCurrency] = useState(plan.currency);
  const [included, setIncluded] = useState(String(plan.includedEmails));
  const [daily, setDaily] = useState(
    plan.limits.daily_emails ? String(plan.limits.daily_emails) : '',
  );
  const [active, setActive] = useState(plan.active);
  function submit(e: FormEvent) {
    e.preventDefault();
    onSave({
      name,
      monthly_price_minor: Math.round(Number(price) * 100),
      currency: currency.toUpperCase(),
      included_emails: Number(included),
      daily_emails: daily.trim() ? Number(daily) : null,
      active,
    });
  }
  return (
    <section>
      <h2>
        {plan.code}{' '}
        <small className="muted">
          {money(plan.monthlyPriceMinor, plan.currency)} · {fmtNum(plan.includedEmails)} emails ·{' '}
          {plan.subscribers} subscribers · {plan.overrides} overrides
        </small>
      </h2>
      <form onSubmit={submit}>
        <label>
          Name <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label>
          Price per month{' '}
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            size={8}
          />
        </label>
        <input
          aria-label="Currency"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          size={4}
        />
        <br />
        <label>
          Included emails{' '}
          <input
            value={included}
            onChange={(e) => setIncluded(e.target.value)}
            inputMode="numeric"
            size={10}
          />
        </label>
        <label>
          Daily cap{' '}
          <input
            value={daily}
            placeholder="none"
            onChange={(e) => setDaily(e.target.value)}
            inputMode="numeric"
            size={8}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            disabled={plan.code === 'free'}
          />{' '}
          Active
        </label>{' '}
        <button type="submit">Save</button>
      </form>
    </section>
  );
}

function NewPlan({ onCreate }: { onCreate: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('0');
  const [included, setIncluded] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await onCreate({
      code,
      name,
      monthly_price_minor: Math.round(Number(price) * 100),
      included_emails: Number(included),
      active: false,
    });
    if (ok) {
      setCode('');
      setName('');
      setIncluded('');
    }
  }
  return (
    <section>
      <h2>New plan</h2>
      <p className="muted">New plans start inactive. Activate one when it is ready to sell.</p>
      <form onSubmit={submit}>
        <input
          aria-label="Code"
          placeholder="code (e.g. business)"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          pattern="[a-z][a-z0-9_-]{1,39}"
        />
        <input
          aria-label="Name"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <input
          aria-label="Price"
          placeholder="Price"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          size={8}
        />
        <input
          aria-label="Included emails"
          placeholder="Included emails"
          value={included}
          onChange={(e) => setIncluded(e.target.value)}
          required
          size={10}
        />
        <button type="submit">Create</button>
      </form>
    </section>
  );
}
