import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins';
import { schema, uuidv7, type Db } from '@ddotmail/db';

export type AuthMailer = {
  sendVerification(to: string, url: string, token: string): Promise<void>;
  sendPasswordReset?(to: string, url: string, token: string): Promise<void>;
};

export type AuthOptions = {
  db: Db;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  mailer: AuthMailer;
  production: boolean;
  signupEnabled?: boolean;
};

export function createAuth(o: AuthOptions) {
  return betterAuth({
    appName: 'DdotsMail',
    baseURL: o.baseURL,
    basePath: '/auth',
    secret: o.secret,
    trustedOrigins: o.trustedOrigins,
    database: drizzleAdapter(o.db, {
      provider: 'pg',
      schema: {
        user: schema.users,
        session: schema.authSessions,
        account: schema.authAccounts,
        verification: schema.authVerifications,
        twoFactor: schema.authTwoFactor,
      },
    }),
    advanced: {
      database: { generateId: () => uuidv7() },
      useSecureCookies: o.production,
    },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    emailAndPassword: {
      enabled: true,
      disableSignUp: o.signupEnabled === false,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user, url, token }) => {
        await o.mailer.sendPasswordReset?.(user.email, url, token);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      expiresIn: 60 * 60 * 24,
      sendVerificationEmail: async ({ user, url, token }) => {
        await o.mailer.sendVerification(user.email, url, token);
      },
    },
    plugins: [twoFactor({ issuer: 'DdotsMail' })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
