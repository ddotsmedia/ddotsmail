'use client';
import { useState, type FormEvent } from 'react';
import { api } from '../../../../lib/api';

type Enable = { totpURI: string; backupCodes: string[] };

/** Two-factor (TOTP) enrolment: password, then scan or type the secret, then confirm a code. */
export default function SecurityPage() {
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<Enable | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function start(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      setSetup(
        await api<Enable>('/auth/two-factor/enable', { method: 'POST', body: { password } }),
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
              required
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
