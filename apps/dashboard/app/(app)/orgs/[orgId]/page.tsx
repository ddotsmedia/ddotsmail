'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../lib/api';
import { useApi } from '../../../../lib/use-api';
import { OrgNav } from '../../../../components/org-nav';

type Project = { id: string; name: string; slug: string };
type Org = { id: string; name: string; role: string };

export default function OrgPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params);
  const org = useApi<{ data: Org }>(`/v1/orgs/${orgId}`);
  const projects = useApi<{ data: Project[] }>(`/v1/orgs/${orgId}/projects`);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      await api(`/v1/orgs/${orgId}/projects`, { method: 'POST', body: { name, slug } });
      setName('');
      setSlug('');
      await projects.reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  return (
    <>
      <h1>{org.data?.data.name ?? 'Organization'}</h1>
      <OrgNav orgId={orgId} current="" />
      {(org.error || projects.error) && <p className="error">{org.error ?? projects.error}</p>}
      <section>
        <h2>Projects</h2>
        {projects.data?.data.length === 0 && <p>No projects yet.</p>}
        <ul>
          {projects.data?.data.map((p) => (
            <li key={p.id}>
              <a href={`/orgs/${orgId}/projects/${p.id}`}>{p.name}</a> <small>{p.slug}</small>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>New project</h2>
        <form onSubmit={create}>
          <input
            name="project-name"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            name="project-slug"
            placeholder="slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            required
          />
          <button type="submit">Create project</button>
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
