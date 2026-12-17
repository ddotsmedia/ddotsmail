'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../../../lib/api';

type Mode = 'sign-in' | 'sign-up' | 'verify' | 'totp' | 'forgot' | 'reset';

const callbackURL = () => `${window.location.origin}/sign-in?verified=1`;

/** Plain-language text for the error codes the API puts in the redirect after a social sign-in. */
export function oauthErrorMessage(code: string | undefined): string | null {
  if (!code) return null;
  const c = code.toLowerCase();
  if (c.includes('account_not_linked'))
    return 'An account with this email already exists. Sign in with your password (verify your email first if you have not), then link the provider from Account security.';
  if (c.includes('invalid_token'))
    return 'That password reset link is invalid or has expired. Request a new one.';
  if (c.includes('signup_closed') || c.includes('sign-up')) return 'Sign-up is currently closed.';
  if (c.includes('disabled')) return 'This account is disabled.';
  if (c.includes('email_not_found') || c.includes('unable_to_get_user_info'))
    return 'The provider did not share a verified email address, so we could not sign you in.';
  if (c.includes('state') || c.includes('please_restart'))
    return 'The sign-in took too long or was interrupted. Please try again.';
  return 'Sign-in with that provider failed. Please try again or use your email and password.';
}

export function SignInForm({
  initialMode,
  verified = false,
  mfa = false,
  oauthError,
  resetToken,
}: {
  initialMode: 'sign-in' | 'sign-up';
  verified?: boolean;
  /** Returned from a social sign-in that still needs the authenticator code. */
  mfa?: boolean;
  oauthError?: string;
  /** Token from the password reset email link. */
  resetToken?: string;
}) {
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : mfa ? 'totp' : initialMode);
  const [notice, setNotice] = useState<string | null>(null);
  const [emailDelivery, setEmailDelivery] = useState(true);
  const [social, setSocial] = useState<{ id: string; label: string }[]>([]);
  const [resent, setResent] = useState<string | null>(null);

  // Already signed in: go straight to the app instead of showing the form again.
  useEffect(() => {
    api<{ session?: unknown } | null>('/auth/get-session')
      .then((s) => {
        if (s && s.session) window.location.href = '/orgs';
      })
      .catch(() => undefined);
    api<{ data: { emailDelivery: boolean; socialProviders?: { id: string; label: string }[] } }>(
      '/v1/platform/status',
    )
      .then((r) => {
        setEmailDelivery(r.data.emailDelivery);
        setSocial(r.data.socialProviders ?? []);
      })
      .catch(() => undefined);
  }, []);

  async function resend() {
    setResent(null);
    try {
      await api('/auth/send-verification-email', {
        method: 'POST',
        body: { email, callbackURL: callbackURL() },
      });
      setResent('Sent again. Check your inbox and spam folder.');
    } catch (err) {
      setResent((err as Error).message || 'Could not send the email');
    }
  }
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(oauthErrorMessage(oauthError));

  async function socialSignIn(provider: string) {
    setError(null);
    try {
      const r = await api<{ url?: string }>('/auth/sign-in/social', {
        method: 'POST',
        body: {
          provider,
          callbackURL: `${window.location.origin}/sign-in?mfa=1`,
          errorCallbackURL: `${window.location.origin}/sign-in`,
        },
      });
      if (r?.url) window.location.href = r.url;
    } catch (err) {
      setError((err as Error).message || 'Could not start sign-in');
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (mode === 'forgot') {
        await api('/auth/request-password-reset', {
          method: 'POST',
          body: { email, redirectTo: `${window.location.origin}/sign-in` },
        });
        setNotice(
          'If an account exists for that address, a reset link is on its way. It works once and expires soon. Check your spam folder too.',
        );
      } else if (mode === 'reset') {
        await api('/auth/reset-password', {
          method: 'POST',
          body: { newPassword: password, token: resetToken },
        });
        setPassword('');
        setNotice('Your password was changed. Sign in with the new one.');
        setMode('sign-in');
      } else if (mode === 'sign-up') {
        await api('/auth/sign-up/email', {
          method: 'POST',
          body: { name, email, password, callbackURL: callbackURL() },
        });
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
        <p>
          We sent a verification link to <strong>{email || 'your address'}</strong>. Open it to
          confirm your account, then sign in. Look in your spam folder too.
        </p>
        {!emailDelivery && (
          <p className="error" role="alert">
            Email sending is not set up on this server yet, so the link cannot arrive. The site
            owner needs to add a sending provider key.
          </p>
        )}
        <p>
          <button onClick={() => void resend()} disabled={!email}>
            Resend email
          </button>{' '}
          <button className="secondary" onClick={() => setMode('sign-in')}>
            Back to sign in
          </button>
        </p>
        {resent && <p role="status">{resent}</p>}
      </section>
    );

  return (
    <section>
      <h1>
        {mode === 'sign-up'
          ? 'Create account'
          : mode === 'totp'
            ? 'Two-factor code'
            : mode === 'forgot'
              ? 'Reset your password'
              : mode === 'reset'
                ? 'Choose a new password'
                : 'Sign in'}
      </h1>
      {notice && <p role="status">{notice}</p>}
      {verified && mode === 'sign-in' && (
        <p role="status">Your email is confirmed. Sign in to continue.</p>
      )}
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
            {mode !== 'reset' && (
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
            )}
            {mode !== 'forgot' && (
              <div>
                <label>
                  {mode === 'reset' ? 'New password' : 'Password'}{' '}
                  <input
                    name="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={12}
                    autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                  />
                </label>
                {mode !== 'sign-in' && <p className="muted">At least 12 characters.</p>}
              </div>
            )}
            {mode === 'sign-up' && (
              <p className="muted">
                By creating an account you agree to the <a href="/legal/terms">terms</a>, the{' '}
                <a href="/legal/acceptable-use">acceptable use policy</a> and the{' '}
                <a href="/legal/privacy">privacy policy</a>. We email a link to confirm your address
                before you can sign in.
              </p>
            )}
          </>
        )}
        <button type="submit">
          {mode === 'sign-up'
            ? 'Create account'
            : mode === 'totp'
              ? 'Verify'
              : mode === 'forgot'
                ? 'Send reset link'
                : mode === 'reset'
                  ? 'Change password'
                  : 'Sign in'}
        </button>{' '}
        {mode === 'sign-in' && (
          <button type="button" className="secondary" onClick={() => setMode('forgot')}>
            Forgot password?
          </button>
        )}
        {(mode === 'forgot' || mode === 'reset') && (
          <button type="button" className="secondary" onClick={() => setMode('sign-in')}>
            Back to sign in
          </button>
        )}
        {mode !== 'totp' && mode !== 'forgot' && mode !== 'reset' && (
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
      {(mode === 'sign-in' || mode === 'sign-up') && social.length > 0 && (
        <div aria-label="Social sign-in">
          <p className="muted">or continue with</p>
          {social.map((p) => (
            <button
              key={p.id}
              type="button"
              className="secondary"
              onClick={() => void socialSignIn(p.id)}
            >
              {p.label}
            </button>
          ))}{' '}
        </div>
      )}
    </section>
  );
}
