import type { ReactNode } from 'react';
import './globals.css';
import { SignOut } from './sign-out';
import { Announcement } from './announcement';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <nav>
        <a href="/orgs">
          <strong>DdotsMail</strong>
        </a>
        <a href="/orgs">Organizations</a>
        <a href="/account/security">Security</a>
        <span style={{ marginLeft: 'auto' }}>
          <SignOut />
        </span>
      </nav>
      <Announcement />
      <main>{children}</main>
    </>
  );
}
