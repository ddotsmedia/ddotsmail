'use client';
import { use, useState } from 'react';
import { Badge, fmtDate, useAction, useList } from '../../../../components/admin/ui';

type Key = {
  id: string;
  orgId: string;
  orgName: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export default function AdminKeys({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const { org } = use(searchParams);
  const [status, setStatus] = useState('active');
  const list = useList<Key>('/v1/admin/api-keys', {
    ...(org ? { org } : {}),
    ...(status ? { status } : {}),
  });
  const act = useAction(list.reload);
  return (
    <>
      <h1>API keys</h1>
      <p className="muted">Search by key prefix or name. Secrets are never shown.</p>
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
          <option value="active">active</option>
          <option value="revoked">revoked</option>
          <option value="">all</option>
        </select>
      </div>
      {act.error}
      <table>
        <thead>
          <tr>
            <th>Prefix</th>
            <th>Name</th>
            <th>Organization</th>
            <th>Scopes</th>
            <th>Last used</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.rows.map((k) => (
            <tr key={k.id}>
              <td>
                <code>{k.prefix}</code>
              </td>
              <td>{k.name}</td>
              <td>
                <a href={`/admin/orgs/${k.orgId}`}>{k.orgName}</a>
              </td>
              <td>
                <small>{k.scopes.join(', ')}</small>
              </td>
              <td>{fmtDate(k.lastUsedAt)}</td>
              <td>
                {k.revokedAt ? (
                  <Badge value="revoked" />
                ) : (
                  <button
                    className="danger"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Revoke key ${k.prefix} of ${k.orgName}? Requests with it fail immediately.`,
                        )
                      )
                        void act.run(`/v1/admin/api-keys/${k.id}/revoke`, 'POST');
                    }}
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
    </>
  );
}
