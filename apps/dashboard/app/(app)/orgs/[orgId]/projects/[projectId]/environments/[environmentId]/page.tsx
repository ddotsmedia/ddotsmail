'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../../../../lib/api';
import { useApi } from '../../../../../../../../lib/use-api';
import { WebhooksSection } from '../../../../../../../../components/webhooks-section';

type Key = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  revokedAt: string | null;
  lastUsedAt: string | null;
};
const SCOPES = ['emails:send', 'emails:read', 'domains:read', 'domains:write', 'webhooks:write'];

type SmtpCred = { id: string; name: string; username: string; revokedAt: string | null };

function SmtpSection({ base }: { base: string }) {
  const creds = useApi<{ data: SmtpCred[] }>(base);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function create(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ data: { username: string; password: string } }>(base, {
        method: 'POST',
        body: { name },
      });
      setSecret(r.data);
      setName('');
      await creds.reload();
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  return (
    <section>
      <h2>SMTP credentials</h2>
      <p>
        Connect with TLS (STARTTLS on 587 or implicit TLS on 465). The From domain must be a
        verified domain of this project.
      </p>
      {secret && (
        <div>
          <strong>Copy the password now. It will not be shown again.</strong>
          <p className="token" data-testid="new-smtp">
            {secret.username} / {secret.password}
          </p>
          <button className="secondary" onClick={() => setSecret(null)}>
            I have copied it
          </button>
        </div>
      )}
      <table>
        <tbody>
          {creds.data?.data.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td>
                <code>{c.username}</code>
              </td>
              <td>{c.revokedAt ? 'revoked' : 'active'}</td>
              <td>
                {!c.revokedAt && (
                  <button
                    className="secondary"
                    onClick={async () => {
                      await api(`${base}/${c.id}`, { method: 'DELETE' });
                      await creds.reload();
                    }}
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={create}>
        <input
          name="smtp-name"
          placeholder="SMTP credential name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <button type="submit">Create SMTP credential</button>
        {err && (
          <p className="error" role="alert">
            {err}
          </p>
        )}
      </form>
    </section>
  );
}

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
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}/environments/${environmentId}/messages`}>
          Message logs
        </a>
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
      <SmtpSection base={`${base.replace(/\/keys$/, '')}/smtp-credentials`} />
      <WebhooksSection base={`${base.replace(/\/keys$/, '')}/webhooks`} />
    </>
  );
}
