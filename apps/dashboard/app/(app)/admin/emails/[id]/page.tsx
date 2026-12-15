'use client';
import { use } from 'react';
import { useApi } from '../../../../../lib/use-api';
import { Badge, fmtDate } from '../../../../../components/admin/ui';

type Detail = {
  id: string;
  orgId: string;
  from: string;
  subject: string;
  status: string;
  source: string;
  stream: string;
  createdAt: string;
  recipients: {
    id: string;
    type: string;
    address: string;
    state: string;
    bounceType: string | null;
    attemptCount: number;
  }[];
  events: {
    recipientId: string;
    type: string;
    occurredAt: string;
    source: string;
    provider: string | null;
  }[];
  attempts: {
    recipientId: string;
    attemptNo: number;
    provider: string;
    outcome: string | null;
    httpStatus: number | null;
    providerErrorCode: string | null;
    startedAt: string;
  }[];
};

export default function AdminEmail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const d = useApi<{ data: Detail }>(`/v1/admin/emails/${id}`);
  const m = d.data?.data;
  if (d.error) return <p className="error">{d.error}</p>;
  if (!m) return <p className="muted">Loading…</p>;
  const addr = new Map(m.recipients.map((r) => [r.id, r.address]));
  return (
    <>
      <h1>{m.subject}</h1>
      <p className="muted">
        {m.from} · {m.source} · {m.stream} · {fmtDate(m.createdAt)} · <Badge value={m.status} /> ·{' '}
        <a href={`/admin/orgs/${m.orgId}`}>organization</a>
      </p>
      <p className="muted">Message bodies are not shown in the admin panel.</p>
      <section>
        <h2>Recipients</h2>
        <table>
          <tbody>
            {m.recipients.map((r) => (
              <tr key={r.id}>
                <td>{r.type}</td>
                <td>{r.address}</td>
                <td>
                  <Badge value={r.state} /> {r.bounceType && <small>{r.bounceType}</small>}
                </td>
                <td>{r.attemptCount} attempts</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>Events</h2>
        <table>
          <tbody>
            {m.events.map((e, i) => (
              <tr key={i}>
                <td>{fmtDate(e.occurredAt)}</td>
                <td>{addr.get(e.recipientId)}</td>
                <td>
                  <Badge value={e.type} />
                </td>
                <td>
                  <small>
                    {e.source}
                    {e.provider ? ` · ${e.provider}` : ''}
                  </small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h2>Provider attempts</h2>
        {m.attempts.length === 0 && <p className="muted">None.</p>}
        <table>
          <tbody>
            {m.attempts.map((a, i) => (
              <tr key={i}>
                <td>{fmtDate(a.startedAt)}</td>
                <td>{addr.get(a.recipientId)}</td>
                <td>
                  #{a.attemptNo} {a.provider}
                </td>
                <td>
                  {a.outcome ?? 'running'} {a.httpStatus ?? ''} {a.providerErrorCode ?? ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
