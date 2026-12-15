'use client';
import { useState } from 'react';
import { Badge, fmtDate, useAction, useList } from '../../../../components/admin/ui';

type Domain = {
  id: string;
  orgId: string;
  orgName: string;
  name: string;
  status: string;
  failureReason: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
};

export default function AdminDomains() {
  const [status, setStatus] = useState('');
  const list = useList<Domain>('/v1/admin/domains', status ? { status } : {});
  const [note, setNote] = useState<string | null>(null);
  const act = useAction(list.reload);
  return (
    <>
      <h1>Domains</h1>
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
          <option value="pending">pending</option>
          <option value="verified">verified</option>
          <option value="failed">failed</option>
          <option value="suspended">suspended</option>
        </select>
      </div>
      {act.error}
      {note && <p role="status">{note}</p>}
      <table>
        <thead>
          <tr>
            <th>Domain</th>
            <th>Organization</th>
            <th>Status</th>
            <th>Last check</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.rows.map((d) => (
            <tr key={d.id}>
              <td>{d.name}</td>
              <td>
                <a href={`/admin/orgs/${d.orgId}`}>{d.orgName}</a>
              </td>
              <td>
                <Badge value={d.status} />{' '}
                {d.failureReason && <small className="muted">{d.failureReason}</small>}
              </td>
              <td>{fmtDate(d.lastCheckedAt)}</td>
              <td>
                <button
                  className="secondary"
                  disabled={act.busy}
                  onClick={async () => {
                    const r = (await act.run(`/v1/admin/domains/${d.id}/recheck`, 'POST')) as {
                      data: { status: string; inconclusive?: boolean };
                    } | null;
                    if (r)
                      setNote(
                        `${d.name}: ${r.data.inconclusive ? 'DNS lookup inconclusive, status unchanged' : r.data.status}`,
                      );
                  }}
                >
                  Re-check DNS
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
