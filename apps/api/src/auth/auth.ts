import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { genericOAuth, twoFactor } from 'better-auth/plugins';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { generateRandomString } from 'better-auth/crypto';
import { isIP } from 'node:net';
import { eq, schema, uuidv7, type Db } from '@ddotmail/db';
import { isSignupOpen } from '../admin/settings.js';
import { sanitize } from '../audit/audit.js';
import type { ConfiguredOAuth } from './oauth-providers.js';

const TWO_FACTOR_COOKIE = 'two_factor';
const TWO_FACTOR_PENDING_SECONDS = 600;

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
  /** Social login providers that are configured (credentials present). Empty = no social login. */
  oauth?: ConfiguredOAuth[];
};

/** Best-effort audit entry for account events (no organisation). Never blocks or fails a sign-in. */
async function auditAuth(
  db: Db | null | undefined,
  e: { userId?: string; action: string; metadata?: Record<string, unknown>; ip?: string | null },
) {
  if (!db) return;
  try {
    await db.insert(schema.auditLogs).values({
      organizationId: null,
      actorType: 'user',
      actorUserId: e.userId ?? null,
      action: e.action,
      targetType: 'user',
      targetId: e.userId ?? null,
      metadata: sanitize(e.metadata ?? {}),
      ip: e.ip && isIP(e.ip) ? e.ip : null,
    });
  } catch {
    /* audit is best effort here */
  }
}

const clientIp = (h: Headers | undefined) =>
  h?.get('x-forwarded-for')?.split(',')[0]?.trim() || h?.get('x-real-ip') || null;

export function createAuth(o: AuthOptions) {
  const unlinking = new Map<string, string>();
  const signupAllowed = async () =>
    o.signupEnabled !== false && (!o.adminDb || (await isSignupOpen(o.adminDb)));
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
    account: {
      accountLinking: {
        enabled: true,
        // Nothing is trusted by name: a provider links to an existing account only when it reports the
        // address as verified, it equals the account's address and that account's own address is verified.
        trustedProviders: [],
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
      },
    },
    rateLimit: {
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/social': { window: 60, max: 10 },
        '/callback/*': { window: 60, max: 20 },
        '/link-social': { window: 60, max: 10 },
        '/unlink-account': { window: 60, max: 10 },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (_user, ctx) => {
            // Social sign-up honours the same signup switch as email sign-up.
            if (ctx?.path?.startsWith('/callback/') && !(await signupAllowed()))
              throw new APIError('FORBIDDEN', {
                message: 'Sign-up is currently closed',
                code: 'SIGNUP_CLOSED',
              });
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [u] = await o.db
              .select({ disabledAt: schema.users.disabledAt })
              .from(schema.users)
              .where(eq(schema.users.id, session.userId));
            if (u?.disabledAt)
              throw new APIError('FORBIDDEN', { message: 'This account is disabled' });
          },
        },
      },
      account: {
        create: {
          after: async (account, ctx) => {
            if (account.providerId === 'credential') return;
            await auditAuth(o.adminDb, {
              userId: account.userId,
              action: 'auth.oauth.account_added',
              metadata: { provider: account.providerId },
              ip: clientIp(ctx?.request?.headers),
            });
          },
        },
      },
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
        if (ctx.path === '/unlink-account') {
          const id = String((ctx.body as { accountId?: unknown } | undefined)?.accountId ?? '');
          const [a] = id
            ? await o.db
                .select({ providerId: schema.authAccounts.providerId })
                .from(schema.authAccounts)
                .where(eq(schema.authAccounts.id, id))
            : [];
          if (a) unlinking.set(id, a.providerId);
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const ip = clientIp(ctx.request?.headers);
        if (ctx.path === '/unlink-account') {
          const id = String((ctx.body as { accountId?: unknown } | undefined)?.accountId ?? '');
          const provider = unlinking.get(id);
          unlinking.delete(id);
          const session = ctx.context.session;
          const [still] = provider
            ? await o.db
                .select({ id: schema.authAccounts.id })
                .from(schema.authAccounts)
                .where(eq(schema.authAccounts.id, id))
            : [];
          if (provider && !still)
            await auditAuth(o.adminDb, {
              userId: session?.user.id,
              action: 'auth.oauth.unlink',
              metadata: { provider },
              ip,
            });
          return;
        }
        if (!ctx.path?.startsWith('/callback/')) return;
        const provider = ctx.params?.id;
        const data = ctx.context.newSession;
        if (!data) {
          // Callback that did not produce a session: a link, or a refused sign-in. Refusals are logged.
          const to = ctx.context.responseHeaders?.get('location') ?? '';
          const err = /[?&]error=([^&]+)/.exec(to)?.[1];
          if (err)
            await auditAuth(o.adminDb, {
              action: 'auth.oauth.refused',
              metadata: { provider, reason: decodeURIComponent(err).slice(0, 80) },
              ip,
            });
          return;
        }
        // Social sign-in must not bypass TOTP. The email path does this inside the twoFactor plugin,
        // which only watches /sign-in/* routes, so the same challenge is started here.
        if (data.user.twoFactorEnabled) {
          const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE, {
            maxAge: TWO_FACTOR_PENDING_SECONDS,
          });
          const sessionCookie = ctx.context.authCookies.sessionToken;
          ctx.setCookie(sessionCookie.name, '', { ...sessionCookie.attributes, maxAge: 0 });
          const dm = ctx.context.authCookies.dontRememberToken;
          ctx.setCookie(dm.name, '', { ...dm.attributes, maxAge: 0 });
          await ctx.context.internalAdapter.deleteSession(data.session.token);
          ctx.context.setNewSession(null);
          const identifier = `2fa-${generateRandomString(20)}`;
          const expiresAt = new Date(Date.now() + TWO_FACTOR_PENDING_SECONDS * 1000);
          await ctx.context.internalAdapter.createVerificationValue({
            value: data.user.id,
            identifier,
            expiresAt,
          });
          await ctx.context.internalAdapter.createVerificationValue({
            value: '0',
            identifier: `2fa-attempts-${identifier}`,
            expiresAt,
          });
          await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
          await auditAuth(o.adminDb, {
            userId: data.user.id,
            action: 'auth.oauth.second_factor_required',
            metadata: { provider },
            ip,
          });
          return;
        }
        await auditAuth(o.adminDb, {
          userId: data.user.id,
          action: 'auth.oauth.sign_in',
          metadata: { provider },
          ip,
        });
      }),
    },
    plugins: [
      twoFactor({ issuer: 'DdotsMail', allowPasswordless: true }),
      genericOAuth({ config: (o.oauth ?? []).map((p) => p.config) }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
