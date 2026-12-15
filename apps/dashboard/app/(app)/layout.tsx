import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import './globals.css';
import { SignOut } from './sign-out';
import { Announcement } from './announcement';
import { AdminLink } from './admin-link';

// App screens (sign-in, dashboard, admin) are never indexed; marketing pages live on the bare domain.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: ReactNode }) {
  // Signed-out visitors (for example on /sign-in) see no account links.
  const signedIn = (await cookies()).getAll().some((c) => c.name.endsWith('session_token'));
  return (
    <>
      <nav>
        <a href={signedIn ? '/orgs' : '/'}>
          <strong>DdotsMail</strong>
        </a>
        {signedIn && (
          <>
            <a href="/orgs">Organizations</a>
            <a href="/account/security">Security</a>
            <AdminLink />
          </>
        )}
        {/* Shows "Sign out" with a live session, otherwise a "Sign in" link. */}
        <span style={{ marginLeft: 'auto' }}>
          <SignOut />
        </span>
      </nav>
      <Announcement />
      <main>{children}</main>
    </>
  );
}
