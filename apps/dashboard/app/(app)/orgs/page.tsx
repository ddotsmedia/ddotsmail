'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../../../lib/api';
import { useApi } from '../../../lib/use-api';

type Org = { id: string; name: string; slug: string; role: string };

export default function Orgs() {
  const { data, error, reload } = useApi<{ data: Org[] }>('/v1/orgs');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      await api('/v1/orgs', { method: 'POST', body: { name, slug } });
      setName('');
      setSlug('');
      await reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  return (
    <>
      <h1>Organizations</h1>
      {error && <p className="error">{error}</p>}
      <section>
        {data?.data.length === 0 && <p>No organizations yet. Create your first one below.</p>}
        <ul>
          {data?.data.map((o) => (
            <li key={o.id}>
              <a href={`/orgs/${o.id}`}>{o.name}</a> <small>({o.role})</small>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>New organization</h2>
        <form onSubmit={create}>
          <input
            name="org-name"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            name="org-slug"
            placeholder="slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            required
          />
          <button type="submit">Create organization</button>
          {formError && (
            <p className="error" role="alert">
              {formError}
            </p>
          )}
        </form>
      </section>
    </>
  );
}
