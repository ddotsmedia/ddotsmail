'use client';
import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../../../lib/api';

type Mode = 'sign-in' | 'sign-up' | 'verify' | 'totp';

export function SignInForm({ initialMode }: { initialMode: 'sign-in' | 'sign-up' }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (mode === 'sign-up') {
        await api('/auth/sign-up/email', { method: 'POST', body: { name, email, password } });
        setMode('verify');
      } else if (mode === 'totp') {
        await api('/auth/two-factor/verify-totp', { method: 'POST', body: { code } });
        window.location.href = '/orgs';
      } else {
        const r = await api<{ twoFactorRedirect?: boolean }>('/auth/sign-in/email', {
          method: 'POST',
          body: { email, password },
        });
        if (r?.twoFactorRedirect) setMode('totp');
        else window.location.href = '/orgs';
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && /verif/i.test(err.message)) {
        setMode('verify');
        return;
      }
      setError((err as Error).message || 'Something went wrong');
    }
  }

  if (mode === 'verify')
    return (
      <section>
        <h1>Check your email</h1>
        <p>We sent a verification link to {email || 'your address'}. Open it, then sign in.</p>
        <button onClick={() => setMode('sign-in')}>Back to sign in</button>
      </section>
    );

  return (
    <section>
      <h1>
        {mode === 'sign-up' ? 'Create account' : mode === 'totp' ? 'Two-factor code' : 'Sign in'}
      </h1>
      <form onSubmit={submit}>
        {mode === 'totp' ? (
          <label>
            Code{' '}
            <input
              name="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          </label>
        ) : (
          <>
            {mode === 'sign-up' && (
              <div>
                <label>
                  Name{' '}
                  <input
                    name="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
              </div>
            )}
            <div>
              <label>
                Email{' '}
                <input
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </label>
            </div>
            <div>
              <label>
                Password{' '}
                <input
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={12}
                />
              </label>
            </div>
          </>
        )}
        <button type="submit">
          {mode === 'sign-up' ? 'Sign up' : mode === 'totp' ? 'Verify' : 'Sign in'}
        </button>{' '}
        {mode !== 'totp' && (
          <button
            type="button"
            className="secondary"
            onClick={() => setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')}
          >
            {mode === 'sign-in' ? 'Create an account' : 'I have an account'}
          </button>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
