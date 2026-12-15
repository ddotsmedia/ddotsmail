'use client';
import { useState } from 'react';
import { Badge, fmtDate, useList } from '../../../../components/admin/ui';

type User = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  isPlatformAdmin: boolean;
  disabledAt: string | null;
  orgCount: number;
  createdAt: string;
};

export default function AdminUsers() {
  const [status, setStatus] = useState('');
  const list = useList<User>('/v1/admin/users', status ? { status } : {});
  return (
    <>
      <h1>Users</h1>
      <div className="row">
        {list.search}
        <select
          aria-label="Filter"
          value={status}
          onChange={(e) => {
            list.setOffset(0);
            setStatus(e.target.value);
          }}
        >
          <option value="">all</option>
          <option value="disabled">disabled</option>
          <option value="admin">platform admins</option>
        </select>
      </div>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Name</th>
            <th>Status</th>
            <th>Orgs</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {list.rows.map((u) => (
            <tr key={u.id}>
              <td>
                <a href={`/admin/users/${u.id}`}>{u.email}</a>
              </td>
              <td>{u.name}</td>
              <td>
                {u.disabledAt ? <Badge value="disabled" /> : <Badge value="active" />}{' '}
                {!u.emailVerified && <Badge value="unverified" />}{' '}
                {u.twoFactorEnabled && <span className="badge">2FA</span>}{' '}
                {u.isPlatformAdmin && <span className="badge warn">admin</span>}
              </td>
              <td>{u.orgCount}</td>
              <td>{fmtDate(u.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}
