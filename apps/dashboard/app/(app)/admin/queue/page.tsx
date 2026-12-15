'use client';
import { useApi } from '../../../../lib/use-api';
import { Badge, fmtDate, fmtNum } from '../../../../components/admin/ui';

type Q = {
  recipients24h: { state: string; n: number }[];
  outbox: { pending: number; oldest: string | null; failing: number };
  stuckSending: number;
  dueNow: number;
  providerAttempts1h: { provider: string; outcome: string | null; n: number }[];
  webhookDeliveries24h: { state: string; n: number }[];
  bullmq: Record<string, number> | { error: string } | null;
};

export default function AdminQueue() {
  const { data, error, reload } = useApi<{ data: Q }>('/v1/admin/queue');
  const q = data?.data;
  return (
    <>
      <h1>Queue and workers</h1>
      <button className="secondary" onClick={() => void reload()}>
        Refresh
      </button>
      {error && <p className="error">{error}</p>}
      {q && (
        <>
          <div className="stats" style={{ marginTop: '1rem' }}>
            <div className="stat">
              <span className="muted">Outbox pending</span>
              <strong>{fmtNum(q.outbox.pending)}</strong>
              <small className="muted">oldest {fmtDate(q.outbox.oldest)}</small>
            </div>
            <div className="stat">
              <span className="muted">Outbox retrying</span>
              <strong>{fmtNum(q.outbox.failing)}</strong>
            </div>
            <div className="stat">
              <span className="muted">Due to send now</span>
              <strong>{fmtNum(q.dueNow)}</strong>
            </div>
            <div className="stat">
              <span className="muted">Stuck sending (over 15 min)</span>
              <strong>{fmtNum(q.stuckSending)}</strong>
            </div>
          </div>
          <p className="muted">
            Messages pile up in the outbox or as due when the worker is not running or has no
            sending provider.
          </p>
          <section>
            <h2>Send queue (Redis)</h2>
            {q.bullmq === null ? (
              <p className="muted">Not available.</p>
            ) : 'error' in q.bullmq ? (
              <p className="error">Redis: {String(q.bullmq.error)}</p>
            ) : (
              <p>
                {Object.entries(q.bullmq)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(' · ')}
              </p>
            )}
          </section>
          <section>
            <h2>Recipients by state (24 hours)</h2>
            <p>
              {q.recipients24h.length === 0
                ? 'No recipients.'
                : q.recipients24h.map((r) => (
                    <span key={r.state} style={{ marginRight: '1rem' }}>
                      <Badge value={r.state} /> {fmtNum(r.n)}
                    </span>
                  ))}
            </p>
          </section>
          <section>
            <h2>Provider attempts (last hour)</h2>
            {q.providerAttempts1h.length === 0 && <p className="muted">None.</p>}
            <table>
              <tbody>
                {q.providerAttempts1h.map((p, i) => (
                  <tr key={i}>
                    <td>{p.provider}</td>
                    <td>{p.outcome ?? 'running'}</td>
                    <td>{fmtNum(p.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h2>Webhook deliveries (24 hours)</h2>
            <p>
              {q.webhookDeliveries24h.length === 0
                ? 'None.'
                : q.webhookDeliveries24h.map((w) => `${w.state} ${w.n}`).join(' · ')}
            </p>
          </section>
        </>
      )}
    </>
  );
}
