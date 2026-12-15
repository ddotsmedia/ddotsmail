'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../../../lib/api';
import { useApi } from '../../../../../../../lib/use-api';

type Rec = {
  purpose: string;
  type: string;
  host: string;
  value: string;
  required: boolean;
  status: string;
};
type Domain = {
  id: string;
  name: string;
  status: string;
  failureReason: string | null;
  records?: Rec[];
};

export default function DomainsPage({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
}) {
  const { orgId, projectId } = use(params);
  const base = `/v1/orgs/${orgId}/projects/${projectId}/domains`;
  const list = useApi<{ data: Domain[] }>(base);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<Domain | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ data: Domain }>(base, { method: 'POST', body: { name } });
      setOpen(r.data);
      setName('');
      await list.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function show(id: string) {
    setOpen((await api<{ data: Domain }>(`${base}/${id}`)).data);
  }
  async function verify(id: string) {
    setOpen(
      (await api<{ data: Domain }>(`${base}/${id}/verify`, { method: 'POST', body: {} })).data,
    );
    await list.reload();
  }
  async function remove(id: string) {
    await api(`${base}/${id}`, { method: 'DELETE' });
    setOpen(null);
    await list.reload();
  }

  return (
    <>
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}`}>&larr; Project</a>
      </p>
      <h1>Sending domains</h1>
      {(list.error || err) && <p className="error">{list.error ?? err}</p>}
      <section>
        <table>
          <tbody>
            {list.data?.data.map((d) => (
              <tr key={d.id}>
                <td>{d.name}</td>
                <td>{d.status}</td>
                <td>{d.failureReason}</td>
                <td>
                  <button className="secondary" onClick={() => show(d.id)}>
                    DNS records
                  </button>{' '}
                  <button className="secondary" onClick={() => remove(d.id)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.data.length === 0 && <p>No domains yet.</p>}
      </section>
      {open?.records && (
        <section>
          <h2>DNS records for {open.name}</h2>
          <p>Publish these TXT records at your DNS provider, then check. DMARC is optional.</p>
          <table>
            <thead>
              <tr>
                <th>Purpose</th>
                <th>Host</th>
                <th>Value</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {open.records.map((r) => (
                <tr key={r.purpose}>
                  <td>{r.purpose}</td>
                  <td>
                    <code>{r.host}</code>
                  </td>
                  <td>
                    <code style={{ wordBreak: 'break-all' }}>{r.value}</code>
                  </td>
                  <td>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => verify(open.id)}>Check DNS now</button>
        </section>
      )}
      <section>
        <h2>Add a domain</h2>
        <form onSubmit={add}>
          <input
            name="domain-name"
            placeholder="mail.example.com"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <button type="submit">Add domain</button>
        </form>
      </section>
    </>
  );
}
