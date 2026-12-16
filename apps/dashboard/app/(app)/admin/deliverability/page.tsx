'use client';
import { useState } from 'react';
import { Badge, fmtDate, useAction, useList } from '../../../../components/admin/ui';

type Ev = {
  orgId: string;
  orgName: string;
  messageId: string;
  type: string;
  occurredAt: string;
  provider: string | null;
  address: string;
  bounceType: string | null;
};
type Sup = {
  id: string;
  orgId: string;
  orgName: string;
  address: string;
  reason: string;
  stream: string;
  createdAt: string;
};

export default function AdminDeliverability() {
  const [tab, setTab] = useState<'bounced' | 'complained' | 'suppressions'>('bounced');
  return (
    <>
      <h1>Bounces, complaints and suppressions</h1>
      <p className="row">
        {(['bounced', 'complained', 'suppressions'] as const).map((t) =>
          t === tab ? (
            <strong key={t}>{t}</strong>
          ) : (
            <button key={t} className="secondary" onClick={() => setTab(t)}>
              {t}
            </button>
          ),
        )}
      </p>
      {tab === 'suppressions' ? <Suppressions /> : <Events key={tab} type={tab} />}
    </>
  );
}

function Events({ type }: { type: string }) {
  const list = useList<Ev>('/v1/admin/deliverability/events', { type });
  return (
    <>
      {list.error && <p className="error">{list.error}</p>}
      {list.rows.length === 0 && <p className="muted">None.</p>}
      <table>
        <tbody>
          {list.rows.map((e, i) => (
            <tr key={i}>
              <td>{fmtDate(e.occurredAt)}</td>
              <td>{e.address}</td>
              <td>
                <Badge value={e.type} /> {e.bounceType && <small>{e.bounceType}</small>}
              </td>
              <td>
                <a href={`/admin/orgs/${e.orgId}`}>{e.orgName}</a>
              </td>
              <td>
                <a href={`/admin/emails/${e.messageId}`}>message</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}

function Suppressions() {
  const list = useList<Sup>('/v1/admin/deliverability/suppressions');
  const act = useAction(list.reload);
  return (
    <>
      {list.search}
      {act.error}
      <table>
        <tbody>
          {list.rows.map((s) => (
            <tr key={s.id}>
              <td>{s.address}</td>
              <td>
                <small>{s.reason.replace(/_/g, ' ')}</small>
              </td>
              <td>
                <small>{s.stream}</small>
              </td>
              <td>
                <a href={`/admin/orgs/${s.orgId}`}>{s.orgName}</a>
              </td>
              <td>{fmtDate(s.createdAt)}</td>
              <td>
                <button
                  className="secondary"
                  onClick={() => {
                    if (window.confirm(`Allow mail to ${s.address} again for ${s.orgName}?`))
                      void act.run(`/v1/admin/deliverability/suppressions/${s.id}`, 'DELETE');
                  }}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}
