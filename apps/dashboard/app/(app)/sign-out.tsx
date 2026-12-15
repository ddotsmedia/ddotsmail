'use client';
import { api } from '../../lib/api';

export function SignOut() {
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
