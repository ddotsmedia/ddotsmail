'use client';
import { useState } from 'react';
import { Badge, fmtDate, useList } from '../../../../components/admin/ui';

type Org = {
  id: string;
  name: string;
  slug: string;
  status: string;
  owner: string | null;
  members: number;
  openFlags: number;
  warmupExempt: boolean;
  deletedAt: string | null;
  createdAt: string;
};

export default function AdminOrgs() {
  const [status, setStatus] = useState('');
  const list = useList<Org>('/v1/admin/orgs', status ? { status } : {});
  return (
    <>
      <h1>Organizations</h1>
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
          <option value="active">active</option>
          <option value="suspended">suspended</option>
          <option value="deleted">deleted</option>
        </select>
      </div>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Owner</th>
            <th>Status</th>
            <th>Members</th>
            <th>Flags</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {list.rows.map((o) => (
            <tr key={o.id}>
              <td>
                <a href={`/admin/orgs/${o.id}`}>{o.name}</a>{' '}
                <small className="muted">{o.slug}</small>
              </td>
              <td>{o.owner ?? '-'}</td>
              <td>
                <Badge value={o.deletedAt ? 'deleted' : o.status} />{' '}
                {o.warmupExempt && <span className="badge">warm-up exempt</span>}
              </td>
              <td>{o.members}</td>
              <td>{o.openFlags ? <Badge value={`${o.openFlags} open`} /> : '-'}</td>
              <td>{fmtDate(o.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}
