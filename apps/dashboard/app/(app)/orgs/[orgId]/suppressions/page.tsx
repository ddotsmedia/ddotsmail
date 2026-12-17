'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../lib/api';
import { useApi } from '../../../../../lib/use-api';
import { OrgNav } from '../../../../../components/org-nav';

type Suppression = {
  id: string;
  address: string;
  reason: string;
  stream: string;
  createdAt: string;
};

export default function SuppressionsPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params);
  const base = `/v1/orgs/${orgId}/suppressions`;
  const list = useApi<{ data: Suppression[] }>(base);
  const [address, setAddress] = useState('');
  const [stream, setStream] = useState('all');
  const [filter, setFilter] = useState('');
  const [err, setErr] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api(base, { method: 'POST', body: { address, stream } });
      setAddress('');
      await list.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function remove(s: Suppression) {
    if (!window.confirm(`Allow mail to ${s.address} again?`)) return;
    setErr(null);
    try {
      await api(`${base}/${s.id}`, { method: 'DELETE' });
      await list.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  const rows = (list.data?.data ?? []).filter((s) => s.address.includes(filter.toLowerCase()));

  return (
    <>
      <h1>Suppressions</h1>
      <OrgNav orgId={orgId} current="/suppressions" />
      {(list.error || err) && (
        <p className="error" role="alert">
          {list.error ?? err}
        </p>
      )}
      <section>
        <p>
          We never send to these addresses. Hard bounces and spam complaints are added
          automatically. Remove an address only if you are sure it is valid again.
        </p>
        <form onSubmit={add}>
          <input
            name="suppression-address"
            type="email"
            placeholder="address@example.com"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            required
          />
          <select value={stream} onChange={(e) => setStream(e.target.value)} name="stream">
            <option value="all">all streams</option>
            <option value="transactional">transactional</option>
            <option value="marketing">marketing</option>
          </select>
          <button type="submit">Add</button>
        </form>
      </section>
      <section>
        <input
          aria-label="Filter"
          placeholder="Filter by address"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {rows.length === 0 && <p>No suppressed addresses.</p>}
        <table>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>{s.address}</td>
                <td>
                  <small>{s.reason.replace(/_/g, ' ')}</small>
                </td>
                <td>
                  <small>{s.stream}</small>
                </td>
                <td>
                  <small>{s.createdAt.slice(0, 10)}</small>
                </td>
                <td>
                  <button className="secondary" onClick={() => void remove(s)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
