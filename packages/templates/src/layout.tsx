import { Body, Container, Head, Html, Preview, Section, Text } from '@react-email/components';
import type { ReactNode } from 'react';

/** Shared shell for first-party mail. Customer templates never go through React. */
export function Layout({ preview, children }: { preview: string; children: ReactNode }) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: '#f6f7f9', fontFamily: 'Arial, sans-serif', margin: 0 }}>
        <Container
          style={{ maxWidth: 520, margin: '24px auto', backgroundColor: '#fff', padding: 24 }}
        >
          <Section>{children}</Section>
          <Text style={{ color: '#8a8f98', fontSize: 12 }}>Sent by DdotsMail</Text>
        </Container>
      </Body>
    </Html>
  );
}
