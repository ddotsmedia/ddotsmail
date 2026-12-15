'use client';
import { use } from 'react';
import { useApi } from '../../../../../lib/use-api';
import {
  Badge,
  ReasonButton,
  TypedConfirm,
  fmtDate,
  useAction,
} from '../../../../../components/admin/ui';

type Detail = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  isPlatformAdmin: boolean;
  disabledAt: string | null;
  disabledReason: string | null;
  createdAt: string;
  activeSessions: number;
  memberships: { orgId: string; name: string; slug: string; status: string; role: string }[];
};

export default function AdminUser({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const base = `/v1/admin/users/${id}`;
  const d = useApi<{ data: Detail }>(base);
  const act = useAction(d.reload);
  const u = d.data?.data;
  if (d.error) return <p className="error">{d.error}</p>;
  if (!u) return <p className="muted">Loading…</p>;
  return (
    <>
      <h1>
        {u.email} {u.disabledAt ? <Badge value="disabled" /> : <Badge value="active" />}
      </h1>
      <p className="muted">
        {u.name} · joined {fmtDate(u.createdAt)} · email{' '}
        {u.emailVerified ? 'verified' : 'not verified'} · 2FA {u.twoFactorEnabled ? 'on' : 'off'} ·{' '}
        {u.activeSessions} active sessions
        {u.isPlatformAdmin && ' · platform admin'}
      </p>
      {act.error}
      {u.disabledAt && (
        <p className="error">
          Disabled {fmtDate(u.disabledAt)}: {u.disabledReason}
        </p>
      )}
      <section>
        <h2>Actions</h2>
        <div className="row">
          {u.disabledAt ? (
            <button onClick={() => void act.run(`${base}/enable`, 'POST')}>Enable account</button>
          ) : (
            <ReasonButton
              label="Disable and sign out"
              danger
              onSubmit={(reason) => void act.run(`${base}/disable`, 'POST', { reason })}
            />
          )}
          <button
            className="secondary"
            onClick={() => {
              const grant = !u.isPlatformAdmin;
              if (
                window.confirm(
                  grant
                    ? `Make ${u.email} a platform admin?`
                    : `Remove platform admin from ${u.email}?`,
                )
              )
                void act.run(`${base}/platform-admin`, 'POST', { grant });
            }}
          >
            {u.isPlatformAdmin ? 'Remove platform admin' : 'Make platform admin'}
          </button>
          {!u.emailVerified && (
            <ReasonButton
              label="Mark email verified"
              onSubmit={(reason) => void act.run(`${base}/verify-email`, 'POST', { reason })}
            />
          )}
        </div>
        <div style={{ marginTop: '1rem' }}>
          <TypedConfirm
            label="Delete user permanently"
            expect={u.email}
            onConfirm={async (confirm) => {
              if (await act.run(`${base}/delete`, 'POST', { confirm }))
                window.location.href = '/admin/users';
            }}
          >
            <p>
              Deletes the account, its sessions and memberships. Refused while the user is the only
              owner of an organization: disable the account instead.
            </p>
          </TypedConfirm>
        </div>
      </section>
      <section>
        <h2>Organizations</h2>
        {u.memberships.length === 0 && <p className="muted">None.</p>}
        <table>
          <tbody>
            {u.memberships.map((m) => (
              <tr key={m.orgId}>
                <td>
                  <a href={`/admin/orgs/${m.orgId}`}>{m.name}</a>
                </td>
                <td>{m.role}</td>
                <td>
                  <Badge value={m.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
