import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SITE_NAME, siteOrigin } from '../lib/seo';

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: SITE_NAME,
  description: 'Transactional email API and SMTP relay for developers, by Ddotsmedia.',
  applicationName: SITE_NAME,
};

export const viewport: Viewport = { themeColor: '#f7f5ef' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
