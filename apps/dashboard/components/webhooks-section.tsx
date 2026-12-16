'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useApi } from '../lib/use-api';
import { WEBHOOK_EVENTS } from '../lib/webhook-events';

type Endpoint = {
  id: string;
  url: string;
  events: string[];
  status: string;
  disabledReason: string | null;
  consecutiveFailures: number;
};

/** Webhook endpoints of one environment: list, add (secret shown once), delete. */
export function WebhooksSection({ base }: { base: string }) {
  const list = useApi<{ data: Endpoint[] }>(base);
  const [url, setUrl] = useState('');
  const [all, setAll] = useState(true);
  const [events, setEvents] = useState<string[]>(['email.delivered', 'email.bounced']);
  const [secret, setSecret] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ data: { signing_secret: string } }>(base, {
        method: 'POST',
        body: { url, events: all ? ['*'] : events },
      });
      setSecret(r.data.signing_secret);
      setUrl('');
      await list.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function remove(ep: Endpoint) {
    if (!window.confirm(`Stop sending events to ${ep.url}?`)) return;
    setErr(null);
    try {
      await api(`${base}/${ep.id}`, { method: 'DELETE' });
      await list.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  const toggle = (ev: string) =>
    setEvents((cur) => (cur.includes(ev) ? cur.filter((x) => x !== ev) : [...cur, ev]));

  return (
    <section>
      <h2>Webhooks</h2>
      <p>
        We POST signed events to your HTTPS endpoint and retry for about a day. Verify the{' '}
        <code>ddotmail-signature</code> header with the signing secret.
      </p>
      {secret && (
        <div>
          <strong>Copy the signing secret now. It will not be shown again.</strong>
          <p className="token" data-testid="new-webhook-secret">
            {secret}
          </p>
          <button className="secondary" onClick={() => setSecret(null)}>
            I have copied it
          </button>
        </div>
      )}
      {list.data?.data.length === 0 && <p>No endpoints yet.</p>}
      <table>
        <tbody>
          {list.data?.data.map((ep) => (
            <tr key={ep.id}>
              <td style={{ wordBreak: 'break-all' }}>{ep.url}</td>
              <td>
                <small>{ep.events.includes('*') ? 'all events' : ep.events.join(', ')}</small>
              </td>
              <td>
                <small>
                  {ep.status}
                  {ep.disabledReason ? ` (${ep.disabledReason})` : ''}
                  {ep.consecutiveFailures > 0 ? `, ${ep.consecutiveFailures} failures` : ''}
                </small>
              </td>
              <td>
                <button className="secondary" onClick={() => void remove(ep)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={create}>
        <input
          name="webhook-url"
          type="url"
          placeholder="https://example.com/webhooks/ddotmail"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
          style={{ minWidth: '60%' }}
        />
        <div>
          <label>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> All
            events
          </label>
          {!all &&
            WEBHOOK_EVENTS.map((ev) => (
              <label key={ev} style={{ marginLeft: '0.75rem' }}>
                <input type="checkbox" checked={events.includes(ev)} onChange={() => toggle(ev)} />{' '}
                {ev}
              </label>
            ))}
        </div>
        <button type="submit" disabled={!all && events.length === 0}>
          Add endpoint
        </button>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
      </form>
    </section>
  );
}
