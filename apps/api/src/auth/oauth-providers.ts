import type { GenericOAuthConfig } from 'better-auth/plugins';

/** What the registry needs to build a provider. Credentials come from env (`<ID>_CLIENT_ID/_SECRET`). */
export type OAuthEnv = Record<string, unknown>;

type Creds = { clientId: string; clientSecret: string; redirectURI: string; env: OAuthEnv };
type Profile = {
  id: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  image?: string;
};

export type OAuthProviderDef = {
  /** Provider id used in URLs: /auth/callback/<id>. Env prefix is its upper-case form. */
  id: string;
  label: string;
  build(c: Creds): GenericOAuthConfig;
};

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
  return res.ok ? ((await res.json()) as T) : null;
}

function mapProfile(p: Profile | null) {
  return p ? { ...p, name: p.name || p.email.split('@')[0] } : null;
}

/**
 * Adding a provider = adding an entry here (and its env vars). `emailVerified` must only be true when
 * the provider itself vouches for the address: only then may it link to an existing account or skip the
 * verification email.
 */
export const OAUTH_PROVIDERS: OAuthProviderDef[] = [
  {
    id: 'google',
    label: 'Google',
    build: (c) => ({
      providerId: 'google',
      clientId: c.clientId,
      clientSecret: c.clientSecret,
      redirectURI: c.redirectURI,
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
      scopes: ['openid', 'email', 'profile'],
      pkce: true,
      getUserInfo: async (t) => {
        const u = await getJson<{
          sub: string;
          email?: string;
          email_verified?: boolean;
          name?: string;
          picture?: string;
        }>('https://openidconnect.googleapis.com/v1/userinfo', {
          authorization: `Bearer ${t.accessToken}`,
        });
        if (!u?.email) return null;
        return mapProfile({
          id: u.sub,
          email: u.email,
          emailVerified: u.email_verified === true,
          name: u.name,
          image: u.picture,
        });
      },
    }),
  },
  {
    id: 'github',
    label: 'GitHub',
    build: (c) => ({
      providerId: 'github',
      clientId: c.clientId,
      clientSecret: c.clientSecret,
      redirectURI: c.redirectURI,
      authorizationUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      scopes: ['read:user', 'user:email'],
      pkce: true,
      getUserInfo: async (t) => {
        const h = {
          authorization: `Bearer ${t.accessToken}`,
          'user-agent': 'ddotsmail',
          'x-github-api-version': '2022-11-28',
        };
        const u = await getJson<{
          id: number;
          login: string;
          name?: string | null;
          avatar_url?: string;
        }>('https://api.github.com/user', h);
        const emails = await getJson<{ email: string; primary: boolean; verified: boolean }[]>(
          'https://api.github.com/user/emails',
          h,
        );
        // Only a verified address counts. The profile "email" field is not proof of ownership.
        const e = emails?.find((x) => x.primary && x.verified) ?? emails?.find((x) => x.verified);
        if (!u || !e) return null;
        return mapProfile({
          id: String(u.id),
          email: e.email,
          emailVerified: true,
          name: u.name || u.login,
          image: u.avatar_url,
        });
      },
    }),
  },
  {
    id: 'microsoft',
    label: 'Microsoft',
    build: (c) => {
      const tenant = String(c.env.MICROSOFT_TENANT_ID || 'common');
      return {
        providerId: 'microsoft',
        clientId: c.clientId,
        clientSecret: c.clientSecret,
        redirectURI: c.redirectURI,
        authorizationUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
        tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        scopes: ['openid', 'email', 'profile'],
        pkce: true,
        getUserInfo: async (t) => {
          const u = await getJson<{
            sub: string;
            email?: string;
            name?: string;
            picture?: string;
          }>('https://graph.microsoft.com/oidc/userinfo', {
            authorization: `Bearer ${t.accessToken}`,
          });
          if (!u?.email) return null;
          // Microsoft does not prove mailbox ownership, so this is never "verified": no linking, and
          // a new account still gets the normal verification email.
          return mapProfile({ id: u.sub, email: u.email, emailVerified: false, name: u.name });
        },
      };
    },
  },
];

export type ConfiguredOAuth = { id: string; label: string; config: GenericOAuthConfig };

/**
 * Providers whose client id and secret are both set. `dashboardUrl` is the browser-facing origin: the
 * callback goes through the dashboard's /api proxy so the session cookie lands on the dashboard host.
 */
export function configuredOAuth(
  env: OAuthEnv,
  dashboardUrl: string,
  defs: OAuthProviderDef[] = OAUTH_PROVIDERS,
): ConfiguredOAuth[] {
  const out: ConfiguredOAuth[] = [];
  for (const d of defs) {
    const prefix = d.id.toUpperCase();
    const clientId = String(env[`${prefix}_CLIENT_ID`] ?? '').trim();
    const clientSecret = String(env[`${prefix}_CLIENT_SECRET`] ?? '').trim();
    if (!clientId || !clientSecret) continue;
    const redirectURI = `${dashboardUrl.replace(/\/+$/, '')}/api/auth/callback/${d.id}`;
    out.push({
      id: d.id,
      label: d.label,
      config: d.build({ clientId, clientSecret, redirectURI, env }),
    });
  }
  return out;
}
