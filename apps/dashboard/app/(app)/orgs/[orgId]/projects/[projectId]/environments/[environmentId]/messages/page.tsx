'use client';
import { use, useState } from 'react';
import { api } from '../../../../../../../../../lib/api';
import { useApi } from '../../../../../../../../../lib/use-api';

type Msg = { id: string; status: string; from: string; subject: string | null; createdAt: string };
type Event = { id: string; type: string; occurredAt: string; source: string };
type Attempt = { attemptNo: number; provider: string; outcome: string };
type Detail = {
  id: string;
  subject: string | null;
  recipients: {
    id: string;
    address: string;
    state: string;
    timeline: Event[];
    attempts: Attempt[];
  }[];
};

export default function MessagesPage({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string; environmentId: string }>;
}) {
  const { orgId, projectId, environmentId } = use(params);
  const base = `/v1/orgs/${orgId}/projects/${projectId}/environments/${environmentId}/messages`;
  const list = useApi<{ data: Msg[] }>(base);
  const [open, setOpen] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function show(id: string) {
    try {
      setOpen((await api<{ data: Detail }>(`${base}/${id}`)).data);
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  return (
    <>
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}/environments/${environmentId}`}>
          &larr; Environment
        </a>
      </p>
      <h1>Message logs</h1>
      {(list.error || err) && <p className="error">{list.error ?? err}</p>}
      <section>
        <table>
          <tbody>
            {list.data?.data.map((m) => (
              <tr key={m.id}>
                <td>{m.subject ?? '(no subject)'}</td>
                <td>{m.from}</td>
                <td>{m.status}</td>
                <td>
                  <button className="secondary" onClick={() => void show(m.id)}>
                    Timeline
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.data.length === 0 && <p>No messages yet.</p>}
      </section>
      {open && (
        <section data-testid="timeline">
          <h2>{open.subject ?? '(no subject)'}</h2>
          {open.recipients.map((r) => (
            <div key={r.id}>
              <strong>{r.address}</strong> ({r.state})
              <ol>
                {r.timeline.map((e) => (
                  <li key={e.id}>
                    {e.type} · {e.source} · {new Date(e.occurredAt).toLocaleString()}
                  </li>
                ))}
              </ol>
              {r.attempts.length > 0 && (
                <p>
                  Attempts:{' '}
                  {r.attempts.map((a) => `#${a.attemptNo} ${a.provider} ${a.outcome}`).join(', ')}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
