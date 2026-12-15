'use client';
import { use, useState } from 'react';
import { Badge, fmtDate, useList } from '../../../../components/admin/ui';

type Msg = {
  id: string;
  orgId: string;
  orgName: string;
  from: string;
  subject: string;
  status: string;
  source: string;
  recipients: number;
  createdAt: string;
};

export default function AdminEmails({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const { org } = use(searchParams);
  const [status, setStatus] = useState('');
  const list = useList<Msg>('/v1/admin/emails', {
    ...(org ? { org } : {}),
    ...(status ? { status } : {}),
  });
  return (
    <>
      <h1>Email logs</h1>
      <p className="muted">
        Search by recipient, sender or subject.{org && ' Filtered to one organization.'}
      </p>
      <div className="row">
        {list.search}
        <select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            list.setOffset(0);
            setStatus(e.target.value);
          }}
        >
          <option value="">all</option>
          {['accepted', 'processing', 'completed', 'failed', 'canceled'].map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Organization</th>
            <th>From</th>
            <th>Subject</th>
            <th>To</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {list.rows.map((m) => (
            <tr key={m.id}>
              <td>
                <a href={`/admin/emails/${m.id}`}>{fmtDate(m.createdAt)}</a>
              </td>
              <td>
                <a href={`/admin/orgs/${m.orgId}`}>{m.orgName}</a>
              </td>
              <td>{m.from}</td>
              <td>{m.subject}</td>
              <td>{m.recipients}</td>
              <td>
                <Badge value={m.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}
