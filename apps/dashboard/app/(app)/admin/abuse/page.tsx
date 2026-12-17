'use client';
import { useState, type FormEvent } from 'react';
import { Badge, fmtDate, useAction, useList } from '../../../../components/admin/ui';

type Flag = {
  id: string;
  orgId: string;
  orgName: string;
  orgStatus: string;
  kind: string;
  level: string;
  value: number;
  windowDays: number;
  sample: number;
  state: string;
  details: { note?: string };
  createdAt: string;
};

export default function AdminAbuse() {
  const [state, setState] = useState('open');
  const list = useList<Flag>('/v1/admin/abuse-flags', { status: state });
  const act = useAction(list.reload);
  const [orgId, setOrgId] = useState('');
  const [note, setNote] = useState('');
  async function create(e: FormEvent) {
    e.preventDefault();
    if (await act.run('/v1/admin/abuse-flags', 'POST', { org_id: orgId.trim(), note })) {
      setOrgId('');
      setNote('');
    }
  }
  return (
    <>
      <h1>Abuse review</h1>
      <p className="muted">
        Flags come from 7-day bounce and complaint rates (the worker checks every 5 minutes and
        suspends automatically above the hard threshold) or are added by hand.
      </p>
      <select
        aria-label="State"
        value={state}
        onChange={(e) => {
          list.setOffset(0);
          setState(e.target.value);
        }}
      >
        <option value="open">open</option>
        <option value="reviewed">reviewed</option>
        <option value="dismissed">dismissed</option>
        <option value="all">all</option>
      </select>
      {act.error}
      {list.rows.length === 0 && <p>No flags.</p>}
      <table>
        <tbody>
          {list.rows.map((f) => (
            <tr key={f.id}>
              <td>{fmtDate(f.createdAt)}</td>
              <td>
                <a href={`/admin/orgs/${f.orgId}`}>{f.orgName}</a> <Badge value={f.orgStatus} />
              </td>
              <td>
                {f.kind.replace(/_/g, ' ')} <Badge value={f.level} />
              </td>
              <td>
                {f.kind === 'manual'
                  ? f.details.note
                  : `${(f.value * 100).toFixed(2)}% of ${f.sample} over ${f.windowDays} days`}
              </td>
              <td>
                {f.state === 'open' ? (
                  <span className="row">
                    <button
                      onClick={() =>
                        void act.run(`/v1/admin/abuse-flags/${f.id}/resolve`, 'POST', {
                          state: 'reviewed',
                        })
                      }
                    >
                      Mark reviewed
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        void act.run(`/v1/admin/abuse-flags/${f.id}/resolve`, 'POST', {
                          state: 'dismissed',
                        })
                      }
                    >
                      Dismiss
                    </button>
                  </span>
                ) : (
                  <Badge value={f.state} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.pager}
      <section>
        <h2>Add a manual flag</h2>
        <form onSubmit={create}>
          <input
            aria-label="Organization id"
            placeholder="Organization id"
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            required
            size={38}
          />
          <input
            aria-label="Note"
            placeholder="What was reported"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required
            minLength={3}
            size={40}
          />
          <button type="submit">Add flag</button>
        </form>
        <p className="muted">To stop sending, open the organization and suspend it.</p>
      </section>
    </>
  );
}
