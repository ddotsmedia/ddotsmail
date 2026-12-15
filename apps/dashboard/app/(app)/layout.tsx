import type { ReactNode } from 'react';
import './globals.css';
import { SignOut } from './sign-out';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <nav>
        <a href="/orgs">
          <strong>DdotsMail</strong>
        </a>
        <a href="/orgs">Organizations</a>
        <span style={{ marginLeft: 'auto' }}>
          <SignOut />
        </span>
      </nav>
      <main>{children}</main>
    </>
  );
}
