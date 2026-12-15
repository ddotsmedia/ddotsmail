import type { ReactNode } from 'react';
import './globals.css';
import { SignOut } from './sign-out';

export const metadata = { title: 'DdotMail' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <a href="/orgs">
            <strong>DdotMail</strong>
          </a>
          <a href="/orgs">Organizations</a>
          <span style={{ marginLeft: 'auto' }}>
            <SignOut />
          </span>
        </nav>
        <main>{children}</main>
      </body>
    </html>
  );
}
