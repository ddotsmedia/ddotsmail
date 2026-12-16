'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

/** Sign out when there is a session, otherwise a link to sign in. */
export function SignOut() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ session?: unknown } | null>('/auth/get-session')
      .then((s) => setSignedIn(Boolean(s && s.session)))
      .catch(() => setSignedIn(false));
  }, []);
  if (signedIn === null) return null;
  if (!signedIn) return <a href="/sign-in">Sign in</a>;
  return (
    <button
      className="secondary"
      onClick={async () => {
        await api('/auth/sign-out', { method: 'POST', body: {} }).catch(() => undefined);
        window.location.href = '/sign-in';
      }}
    >
      Sign out
    </button>
  );
}
