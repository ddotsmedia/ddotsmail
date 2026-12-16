'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../../../../lib/api';
import { oauthErrorMessage } from '../../sign-in/sign-in-form';

type Enable = { totpURI: string; backupCodes: string[] };
type Account = { id: string; providerId: string };
type Social = { id: string; label: string };

/** Sign-in methods: linked providers with unlink, and buttons to link more. */
function SignInMethods() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [providers, setProviders] = useState<Social[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    try {
      setAccounts(await api<Account[]>('/auth/list-accounts'));
    } catch (x) {
      if (x instanceof ApiError && x.status === 401) {
        window.location.href = '/sign-in';
        return;
      }
      setErr((x as Error).message);
    }
  }
  useEffect(() => {
    void load();
    api<{ data: { socialProviders?: Social[] } }>('/v1/platform/status')
      .then((r) => setProviders(r.data.socialProviders ?? []))
      .catch(() => undefined);
    const q = new URLSearchParams(window.location.search);
    if (q.get('linked') === '1') setMsg('Provider linked.');
    const e = q.get('error');
    if (e) setErr(oauthErrorMessage(e));
  }, []);

  const label = (id: string) =>
    id === 'credential' ? 'Email and password' : (providers.find((p) => p.id === id)?.label ?? id);

  async function link(provider: string) {
    setErr(null);
    try {
      const r = await api<{ url?: string }>('/auth/link-social', {
        method: 'POST',
        body: {
          provider,
          callbackURL: `${window.location.origin}/account/security?linked=1`,
          errorCallbackURL: `${window.location.origin}/account/security`,
        },
      });
      if (r?.url) window.location.href = r.url;
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function unlink(a: Account) {
    setErr(null);
    setMsg(null);
    try {
      await api('/auth/unlink-account', { method: 'POST', body: { accountId: a.id } });
      setMsg(`${label(a.providerId)} unlinked.`);
      await load();
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  if (accounts === null && !err) return null;
  const linked = new Set((accounts ?? []).map((a) => a.providerId));
  const canLink = providers.filter((p) => !linked.has(p.id));
  return (
    <section>
      <h2>Sign-in methods</h2>
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      {msg && <p role="status">{msg}</p>}
      <ul>
        {(accounts ?? []).map((a) => (
          <li key={a.id}>
            {label(a.providerId)}{' '}
            <button
              type="button"
              className="secondary"
              disabled={(accounts ?? []).length < 2}
              title={(accounts ?? []).length < 2 ? 'This is your only way to sign in' : undefined}
              onClick={() => void unlink(a)}
            >
              Unlink
            </button>
          </li>
        ))}
      </ul>
      {canLink.length > 0 && (
        <p>
          Link another provider (its email must be verified and match your account):{' '}
          {canLink.map((p) => (
            <button key={p.id} type="button" onClick={() => void link(p.id)}>
              {p.label}
            </button>
          ))}
        </p>
      )}
    </section>
  );
}

/** Two-factor (TOTP) enrolment: password, then scan or type the secret, then confirm a code. */
export default function SecurityPage() {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<Enable | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState(true);
  useEffect(() => {
    api<Account[]>('/auth/list-accounts')
      .then((a) => setHasPassword(a.some((x) => x.providerId === 'credential')))
      .catch(() => undefined);
  }, []);

  async function start(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      setSetup(
        await api<Enable>('/auth/two-factor/enable', {
          method: 'POST',
          body: hasPassword ? { password } : {},
        }),
      );
      setPassword('');
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api('/auth/two-factor/verify-totp', { method: 'POST', body: { code } });
      setDone(true);
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  const secret = setup ? (new URL(setup.totpURI).searchParams.get('secret') ?? '') : '';

  return (
    <>
      <h1>Account security</h1>
      <SignInMethods />
      {err && (
        <p className="error" role="alert">
          {err}
        </p>
      )}
      {done ? (
        <section>
          <p>Two-factor authentication is on. You will be asked for a code when you sign in.</p>
        </section>
      ) : !setup ? (
        <section>
          <h2>Two-factor authentication</h2>
          <p>Use an authenticator app (for example 1Password, Authy or Google Authenticator).</p>
          <form onSubmit={start}>
            <input
              type="password"
              aria-label="Current password"
              placeholder="Current password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required={hasPassword}
              hidden={!hasPassword}
            />
            <button type="submit">Set up</button>
          </form>
        </section>
      ) : (
        <section>
          <h2>Add the key to your app</h2>
          <p>Enter this secret in your authenticator app (time-based, 6 digits):</p>
          <p className="token">{secret}</p>
          <p className="muted">
            Or open this link on the device with the app: <code>{setup.totpURI}</code>
          </p>
          <h3>Backup codes</h3>
          <p>Store these somewhere safe. Each works once if you lose the app.</p>
          <p className="token">{setup.backupCodes.join('  ')}</p>
          <form onSubmit={confirm}>
            <input
              aria-label="Code"
              inputMode="numeric"
              placeholder="6-digit code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
            <button type="submit">Confirm</button>
          </form>
        </section>
      )}
    </>
  );
}
