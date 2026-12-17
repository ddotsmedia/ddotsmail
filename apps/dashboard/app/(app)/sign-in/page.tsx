import { SignInForm } from './sign-in-form';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string | string[] }>;
}) {
  const { mode } = await searchParams;
  return { title: mode === 'sign-up' ? 'Create account · DdotsMail' : 'Sign in · DdotsMail' };
}

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string | string[];
    verified?: string | string[];
    mfa?: string | string[];
    error?: string | string[];
    token?: string | string[];
  }>;
}) {
  const { mode, verified, mfa, error, token } = await searchParams;
  return (
    <SignInForm
      initialMode={mode === 'sign-up' ? 'sign-up' : 'sign-in'}
      verified={verified === '1'}
      mfa={mfa === '1'}
      resetToken={typeof token === 'string' ? token : undefined}
      oauthError={typeof error === 'string' ? error : undefined}
    />
  );
}
