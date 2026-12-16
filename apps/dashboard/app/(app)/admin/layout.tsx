'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { ApiError, api } from '../../../lib/api';
import { ADMIN_TABS, activeTab } from '../../../components/admin/nav';

type State = 'loading' | 'ok' | 'needs2fa' | 'denied' | 'unavailable';

/** Platform admin shell: checks access once, then shows the admin tabs. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/admin';
  const [state, setState] = useState<State>('loading');
  const [email, setEmail] = useState('');
  useEffect(() => {
    api<{ data: { email: string } }>('/v1/admin/me')
      .then((r) => {
        setEmail(r.data.email);
        setState('ok');
      })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 401) window.location.href = '/sign-in';
        else if (e instanceof ApiError && e.code === 'admin_2fa_required') setState('needs2fa');
        else if (e instanceof ApiError && e.status === 503) setState('unavailable');
        else setState('denied');
      });
  }, []);

  if (state === 'loading') return <p className="muted">Loading…</p>;
  if (state === 'denied')
    return (
      <section>
        <h1>No admin access</h1>
        <p>
          This page is for DdotsMail platform admins, and your account is not one. If it should be,
          ask an existing admin to grant it under Admin, Users.
        </p>
        <p>
          <a href="/orgs">Back to your organizations</a>
        </p>
      </section>
    );
  if (state === 'unavailable')
    return (
      <section>
        <h1>Admin panel unavailable</h1>
        <p>The API has no admin database connection (DATABASE_ADMIN_URL is not set).</p>
      </section>
    );
  if (state === 'needs2fa')
    return (
      <section>
        <h1>Two-factor authentication required</h1>
        <p>
          Platform admin access needs an authenticator app on your account.{' '}
          <a href="/account/security">Set up two-factor authentication</a>, then come back.
        </p>
      </section>
    );
  const current = activeTab(pathname);
  return (
    <div className="admin">
      <p className="muted">Platform admin · {email} · every action is recorded in the audit log</p>
      <p className="tabs" aria-label="Admin">
        {ADMIN_TABS.map(([path, label], i) =>
          i === current ? (
            <strong key={path}>{label}</strong>
          ) : (
            <a key={path} href={`/admin${path}`}>
              {label}
            </a>
          ),
        )}
      </p>
      {children}
    </div>
  );
}
