import { SignInForm } from './sign-in-form';

export const metadata = { title: 'Sign in · DdotsMail' };

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string | string[]; verified?: string | string[] }>;
}) {
  const { mode, verified } = await searchParams;
  return (
    <SignInForm
      initialMode={mode === 'sign-up' ? 'sign-up' : 'sign-in'}
      verified={verified === '1'}
    />
  );
}
