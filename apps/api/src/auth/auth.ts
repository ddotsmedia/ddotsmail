import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { twoFactor } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { eq, schema, uuidv7, type Db } from '@ddotmail/db';
import { isSignupOpen } from '../admin/settings.js';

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
  /** Admin-role handle: reads the runtime signup switch (platform_settings). */
  adminDb?: Db | null;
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
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email' && o.adminDb && !(await isSignupOpen(o.adminDb)))
          throw new APIError('FORBIDDEN', { message: 'Sign-up is currently closed' });
        if (ctx.path === '/sign-in/email') {
          const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? '')
            .trim()
            .toLowerCase();
          if (!email) return;
          const [u] = await o.db
            .select({ disabledAt: schema.users.disabledAt })
            .from(schema.users)
            .where(eq(schema.users.email, email));
          if (u?.disabledAt)
            throw new APIError('FORBIDDEN', { message: 'This account is disabled' });
        }
      }),
    },
    plugins: [twoFactor({ issuer: 'DdotsMail' })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
