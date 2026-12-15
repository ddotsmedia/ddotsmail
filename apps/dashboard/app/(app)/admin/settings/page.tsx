'use client';
import { useState, type FormEvent } from 'react';
import { useApi } from '../../../../lib/use-api';
import { Badge, fmtNum, useAction } from '../../../../components/admin/ui';

type Settings = {
  signup: { envEnabled: boolean; open: boolean };
  announcement: { text: string; level: 'info' | 'warning' } | null;
  providers: { name: string; configured: boolean }[];
  admin: { require2fa: boolean; bootstrapEmails: number };
  warmup: { fromDay: number; dailyCap: number | null }[];
  abuse: {
    windowDays: number;
    minSample: number;
    thresholds: Record<string, unknown>;
  };
};

export default function AdminSettings() {
  const s = useApi<{ data: Settings }>('/v1/admin/settings');
  const act = useAction(s.reload);
  const d = s.data?.data;
  if (s.error) return <p className="error">{s.error}</p>;
  if (!d) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>Settings</h1>
      {act.error}
      <section>
        <h2>Sign-up</h2>
        {!d.signup.envEnabled ? (
          <p>
            Sign-up is turned off by the server setting SIGNUP_ENABLED=false. The switch below has
            no effect until that is changed.
          </p>
        ) : null}
        <p>
          New accounts are currently{' '}
          <Badge value={d.signup.open && d.signup.envEnabled ? 'open' : 'closed'} />{' '}
          <button
            className={d.signup.open ? 'danger' : undefined}
            onClick={() =>
              void act.run('/v1/admin/settings', 'PATCH', { signup_open: !d.signup.open })
            }
          >
            {d.signup.open ? 'Close sign-up' : 'Open sign-up'}
          </button>
        </p>
      </section>
      <AnnouncementForm
        key={JSON.stringify(d.announcement)}
        current={d.announcement}
        onSave={(announcement) => void act.run('/v1/admin/settings', 'PATCH', { announcement })}
      />
      <section>
        <h2>Sending providers</h2>
        <p>
          {d.providers.map((p) => (
            <span key={p.name} style={{ marginRight: '1rem' }}>
              {p.name} <Badge value={p.configured ? 'ok' : 'not configured'} />
            </span>
          ))}
        </p>
        <p className="muted">
          Provider keys are server secrets and are changed in the deployment, not here.
        </p>
      </section>
      <section>
        <h2>Limits in code</h2>
        <p>
          New-account warm-up caps:{' '}
          {d.warmup.map((w) => `day ${w.fromDay}+: ${fmtNum(w.dailyCap)}`).join(' · ')}. Lift them
          per organization on its page.
        </p>
        <p>
          Abuse checks: {d.abuse.windowDays}-day window, minimum {d.abuse.minSample} sent.{' '}
          <code>{JSON.stringify(d.abuse.thresholds)}</code>
        </p>
        <p>
          Admin access: 2FA {d.admin.require2fa ? 'required' : 'not required'},{' '}
          {d.admin.bootstrapEmails} bootstrap email(s) configured.
        </p>
      </section>
    </>
  );
}

function AnnouncementForm({
  current,
  onSave,
}: {
  current: Settings['announcement'];
  onSave: (a: Settings['announcement']) => void;
}) {
  const [text, setText] = useState(current?.text ?? '');
  const [level, setLevel] = useState<'info' | 'warning'>(current?.level ?? 'info');
  function submit(e: FormEvent) {
    e.preventDefault();
    onSave(text.trim() ? { text: text.trim(), level } : null);
  }
  return (
    <section>
      <h2>Announcement banner</h2>
      <p className="muted">Shown at the top of the dashboard for every signed-in user.</p>
      <form onSubmit={submit}>
        <input
          aria-label="Announcement"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="No announcement"
          size={60}
          maxLength={500}
        />
        <select
          aria-label="Level"
          value={level}
          onChange={(e) => setLevel(e.target.value as 'info' | 'warning')}
        >
          <option value="info">info</option>
          <option value="warning">warning</option>
        </select>
        <button type="submit">Save</button>
        {current && (
          <button type="button" className="secondary" onClick={() => onSave(null)}>
            Remove
          </button>
        )}
      </form>
    </section>
  );
}
