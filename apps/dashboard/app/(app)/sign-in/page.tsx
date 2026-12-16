import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · DdotsMail' };

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string | string[];
    verified?: string | string[];
    mfa?: string | string[];
    error?: string | string[];
  }>;
}) {
  const { mode, verified, mfa, error } = await searchParams;
  return (
    <SignInForm
      initialMode={mode === 'sign-up' ? 'sign-up' : 'sign-in'}
      verified={verified === '1'}
      mfa={mfa === '1'}
      oauthError={typeof error === 'string' ? error : undefined}
    />
  );
}
