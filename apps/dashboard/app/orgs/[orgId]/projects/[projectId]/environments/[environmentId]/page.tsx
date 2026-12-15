'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../../../lib/api';
import { useApi } from '../../../../../../../lib/use-api';

type Key = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  revokedAt: string | null;
  lastUsedAt: string | null;
};
const SCOPES = ['emails:send', 'emails:read', 'domains:read', 'domains:write', 'webhooks:write'];

export default function EnvironmentPage({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string; environmentId: string }>;
}) {
  const { orgId, projectId, environmentId } = use(params);
  const base = `/v1/orgs/${orgId}/projects/${projectId}/environments/${environmentId}/keys`;
  const keys = useApi<{ data: Key[] }>(base);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['emails:send']);
  const [token, setToken] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    try {
      const r = await api<{ data: { token: string } }>(base, {
        method: 'POST',
        body: { name, scopes },
      });
      setToken(r.data.token);
      setName('');
      await keys.reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  async function revoke(id: string) {
    await api(`${base}/${id}`, { method: 'DELETE' });
    await keys.reload();
  }

  return (
    <>
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}`}>&larr; Environments</a>
      </p>
      <h1>API keys</h1>
      {keys.error && <p className="error">{keys.error}</p>}
      {token && (
        <section>
          <strong>Copy this key now. It will not be shown again.</strong>
          <p className="token" data-testid="new-key">
            {token}
          </p>
          <button className="secondary" onClick={() => setToken(null)}>
            I have copied it
          </button>
        </section>
      )}
      <section>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Prefix</th>
              <th>Scopes</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.data?.data.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>
                  <code>{k.prefix}</code>
                </td>
                <td>{k.scopes.join(', ')}</td>
                <td>{k.revokedAt ? 'revoked' : 'active'}</td>
                <td>
                  {!k.revokedAt && (
                    <button className="secondary" onClick={() => revoke(k.id)}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {keys.data?.data.length === 0 && <p>No keys yet.</p>}
      </section>
      <section>
        <h2>New API key</h2>
        <form onSubmit={create}>
          <input
            name="key-name"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <div>
            {SCOPES.map((s) => (
              <label key={s} style={{ marginRight: '1rem' }}>
                <input
                  type="checkbox"
                  checked={scopes.includes(s)}
                  onChange={(e) =>
                    setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))
                  }
                />{' '}
                {s}
              </label>
            ))}
          </div>
          <button type="submit" disabled={scopes.length === 0}>
            Create key
          </button>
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
