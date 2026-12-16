# Social login (Google, GitHub, Microsoft)

Users can sign in or sign up with Google, GitHub or Microsoft. A provider's button shows on the
sign-in page only when **both** its client id and secret are set, so nothing changes until you do.

You create the OAuth apps yourself (they need your provider accounts). Then put the values in
`deploy/.env` on the VPS and redeploy through GitHub Actions. Never paste secrets into chat, issues or PRs.

## The callback URL

The browser talks to the API through the dashboard (`/api`), so the callback is on the **dashboard** host.
It is `<DASHBOARD_PUBLIC_URL>/api/auth/callback/<provider>`. For production:

| Provider  | Redirect / callback URL                                 |
| --------- | ------------------------------------------------------- |
| Google    | `https://app.ddotsmail.com/api/auth/callback/google`    |
| GitHub    | `https://app.ddotsmail.com/api/auth/callback/github`    |
| Microsoft | `https://app.ddotsmail.com/api/auth/callback/microsoft` |

If `DASHBOARD_PUBLIC_URL` in `deploy/.env` is a different host (for example `https://ddotsmail.com`),
use that host instead. The URL must match exactly. Local dev: `http://localhost:4501/api/auth/callback/<provider>`.

## Google

1. Open https://console.cloud.google.com/ and select (or create) a project.
2. APIs & Services, OAuth consent screen: choose External, app name `DdotsMail`, your support email,
   authorised domain `ddotsmail.com`. Scopes: `openid`, `email`, `profile` (all non-sensitive).
   Publish the app (status "In production"), otherwise only listed test users can sign in.
3. APIs & Services, Credentials, Create credentials, OAuth client ID, type **Web application**.
4. Authorised JavaScript origins: `https://app.ddotsmail.com`.
5. Authorised redirect URIs: `https://app.ddotsmail.com/api/auth/callback/google`.
6. Copy the client id and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## GitHub

1. GitHub, Settings, Developer settings, OAuth Apps, New OAuth App (use an organisation's settings if
   the app should belong to Ddotsmedia).
2. Application name `DdotsMail`, Homepage URL `https://ddotsmail.com`.
3. Authorization callback URL: `https://app.ddotsmail.com/api/auth/callback/github`.
4. Register, then Generate a new client secret.
5. Copy into `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

DdotsMail asks for `read:user` and `user:email`, and only accepts a **verified** email from GitHub.

## Microsoft (optional)

1. https://entra.microsoft.com, App registrations, New registration, name `DdotsMail`.
2. Supported account types: "Accounts in any organizational directory and personal Microsoft accounts".
3. Redirect URI, platform **Web**: `https://app.ddotsmail.com/api/auth/callback/microsoft`.
4. Certificates & secrets, New client secret (note the expiry date).
5. Copy the Application (client) ID and the secret value into `MICROSOFT_CLIENT_ID` and
   `MICROSOFT_CLIENT_SECRET`. `MICROSOFT_TENANT_ID` defaults to `common`.

Microsoft does not prove mailbox ownership, so a Microsoft sign-in is never treated as a verified email:
it cannot link to an existing account, and a new Microsoft account still gets the verification email.

## Environment variables

```
GOOGLE_CLIENT_ID=        GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=        GITHUB_CLIENT_SECRET=
MICROSOFT_CLIENT_ID=     MICROSOFT_CLIENT_SECRET=     MICROSOFT_TENANT_ID=common
```

## Behaviour and security rules

- Sign-in uses the authorization-code flow with a `state` value and PKCE (S256). Session cookies are
  `Secure`, `HttpOnly` in production.
- **New email**: a new account is created. If the provider says the email is verified, the account counts as
  verified and no verification email is sent.
- **Existing email**: the provider is linked only when the provider reports the email as verified, it
  matches the account's email, and the account's own email is already verified. Otherwise sign-in is
  refused with a message (no automatic merge). This blocks takeover through an unverified address.
- **2FA**: a social sign-in never skips TOTP. Accounts with 2FA get the authenticator prompt after the
  provider step, and platform admin 2FA is optional by default (set `ADMIN_REQUIRE_2FA=true` to require it). A social-only user can set up
  2FA from Account security without a password.
- **Sign-up switch**: new social accounts follow the same switch as email sign-up (admin panel and
  `SIGNUP_ENABLED`). Existing users can still sign in. Disabled accounts cannot sign in.
- **Account security page** (`/account/security`): lists sign-in methods, links more providers and unlinks
  them. The last remaining sign-in method cannot be unlinked.
- **Audit log** (global, not per organisation): `auth.oauth.sign_in`, `auth.oauth.account_added`,
  `auth.oauth.unlink`, `auth.oauth.second_factor_required`, `auth.oauth.refused`.
- **Rate limits**: sign-in start 10/min, callback 20/min, link and unlink 10/min per client address.
- No database migration is needed: provider accounts use the existing `auth_accounts` table.

## Adding another provider (for example Apple or X)

Add an entry to `OAUTH_PROVIDERS` in `apps/api/src/auth/oauth-providers.ts` with its endpoints and a
`getUserInfo` that returns `emailVerified: true` only when the provider vouches for the address. Its env
vars are `<ID>_CLIENT_ID` and `<ID>_CLIENT_SECRET`, and its button appears automatically.

## Checking it works

After the deploy, open `https://app.ddotsmail.com/sign-in`: a button per configured provider appears.
`GET https://api.ddotsmail.com/v1/platform/status` lists the enabled providers (ids and labels only).
