import { Button, Heading, Text } from '@react-email/components';
import { Layout } from './layout.js';

export type InviteProps = { orgName: string; inviterName: string; acceptUrl: string; role: string };
export function Invite({ orgName, inviterName, acceptUrl, role }: InviteProps) {
  return (
    <Layout preview={`${inviterName} invited you to ${orgName}`}>
      <Heading as="h1">Join {orgName}</Heading>
      <Text>
        {inviterName} invited you to {orgName} on DdotsMail as {role}.
      </Text>
      <Button href={acceptUrl} style={{ background: '#111', color: '#fff', padding: '10px 16px' }}>
        Accept invitation
      </Button>
      <Text style={{ color: '#8a8f98', fontSize: 12 }}>
        If you did not expect this, ignore this email.
      </Text>
    </Layout>
  );
}

export type VerifyProps = { name: string; verifyUrl: string };
export function VerifyEmail({ name, verifyUrl }: VerifyProps) {
  return (
    <Layout preview="Confirm your email address">
      <Heading as="h1">Confirm your email</Heading>
      <Text>Hi {name}, confirm your address to finish creating your account.</Text>
      <Button href={verifyUrl} style={{ background: '#111', color: '#fff', padding: '10px 16px' }}>
        Confirm email
      </Button>
    </Layout>
  );
}
