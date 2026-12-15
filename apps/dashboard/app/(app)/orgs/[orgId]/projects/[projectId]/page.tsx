'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../../lib/api';
import { useApi } from '../../../../../../lib/use-api';

type Env = { id: string; name: string; sandbox: boolean };
type Project = { id: string; name: string };

export default function ProjectPage({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
}) {
  const { orgId, projectId } = use(params);
  const base = `/v1/orgs/${orgId}/projects/${projectId}`;
  const project = useApi<{ data: Project }>(base);
  const envs = useApi<{ data: Env[] }>(`${base}/environments`);
  const [name, setName] = useState('');
  const [sandbox, setSandbox] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      await api(`${base}/environments`, { method: 'POST', body: { name, sandbox } });
      setName('');
      await envs.reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  return (
    <>
      <p>
        <a href={`/orgs/${orgId}`}>&larr; Projects</a>
      </p>
      <h1>{project.data?.data.name ?? 'Project'}</h1>
      {(project.error || envs.error) && <p className="error">{project.error ?? envs.error}</p>}
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}/domains`}>Sending domains</a>
        {' · '}
        <a href={`/orgs/${orgId}/projects/${projectId}/templates`}>Templates</a>
      </p>
      <section>
        <h2>Environments</h2>
        <ul>
          {envs.data?.data.map((e) => (
            <li key={e.id}>
              <a href={`/orgs/${orgId}/projects/${projectId}/environments/${e.id}`}>{e.name}</a>{' '}
              {e.sandbox && <small>(sandbox)</small>}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>New environment</h2>
        <form onSubmit={create}>
          <input
            name="env-name"
            placeholder="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            pattern="[a-z0-9-]+"
          />
          <label>
            <input
              type="checkbox"
              checked={sandbox}
              onChange={(e) => setSandbox(e.target.checked)}
            />{' '}
            sandbox
          </label>{' '}
          <button type="submit">Create environment</button>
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
