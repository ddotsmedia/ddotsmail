'use client';
import { useState } from 'react';
import { Badge, useAction, useList } from '../../../../components/admin/ui';

type Hook = {
  id: string;
  orgId: string;
  orgName: string;
  url: string;
  status: string;
  consecutiveFailures: number;
  disabledReason: string | null;
  pending: number;
  failed24h: number;
  delivered24h: number;
  createdAt: string;
};

export default function AdminWebhooks() {
  const [status, setStatus] = useState('');
  const list = useList<Hook>('/v1/admin/webhooks', status ? { status } : {});
  const act = useAction(list.reload);
  return (
    <>
      <h1>Webhooks health</h1>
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
          <option value="disabled">disabled</option>
        </select>
      </div>
      {act.error}
      <table>
        <thead>
          <tr>
            <th>URL</th>
            <th>Organization</th>
            <th>Status</th>
            <th>Failure streak</th>
            <th>Pending</th>
            <th>24h ok / failed</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.rows.map((w) => (
            <tr key={w.id}>
              <td>
                <small>{w.url}</small>
              </td>
              <td>
                <a href={`/admin/orgs/${w.orgId}`}>{w.orgName}</a>
              </td>
              <td>
                <Badge value={w.status} />{' '}
                {w.disabledReason && (
                  <small className="muted">{w.disabledReason.replace(/_/g, ' ')}</small>
                )}
              </td>
              <td>{w.consecutiveFailures}</td>
              <td>{w.pending}</td>
              <td>
                {w.delivered24h} / {w.failed24h}
              </td>
              <td>
                {w.status !== 'active' && (
                  <button
                    className="secondary"
                    onClick={() => void act.run(`/v1/admin/webhooks/${w.id}/enable`, 'POST')}
                  >
                    Re-enable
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
