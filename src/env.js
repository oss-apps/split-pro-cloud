import { createEnv } from '@t3-oss/env-nextjs';
import { z } from 'zod';

import { monthlySummarySender } from './server/monthlySummary/sender.js';

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (str) => !str.includes('YOUR_MYSQL_URL_HERE'),
        'You forgot to change the default URL',
      ),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    NEXTAUTH_SECRET: process.env.NODE_ENV === 'production' ? z.string() : z.string().optional(),
    NEXTAUTH_URL: z.preprocess(
      // This makes Vercel deployments not fail if you don't set NEXTAUTH_URL
      // Since NextAuth.js automatically uses the VERCEL_URL if present.
      (str) => process.env.VERCEL_URL ?? str,
      // VERCEL_URL doesn't include `https` so it cant be validated as a URL
      process.env.VERCEL ? z.string() : z.string().url(),
    ),
    NEXTAUTH_URL_INTERNAL: z.preprocess(
      (str) => process.env.VERCEL_URL ?? str,
      process.env.VERCEL ? z.string() : z.string().url(),
    ),
    ENABLE_SENDING_INVITES: z.boolean(),
    INVITE_ONLY: z.boolean(),
    FROM_EMAIL: z.string().optional(),
    EMAIL_SERVER_HOST: z.string().optional(),
    EMAIL_SERVER_PORT: z.string().optional(),
    EMAIL_SERVER_USER: z.string().optional(),
    EMAIL_SERVER_PASSWORD: z.string().optional(),
    /**
     * useSend API key (useSend was called Unsend), for the monthly summary email's batch sends.
     * That email isn't sent when unset.
     */
    UNSEND_API_KEY: z.string().optional(),
    MONTHLY_SUMMARY_FROM_EMAIL: monthlySummarySender.optional(),
    TURNSTILE_SECRET_KEY: z.string().optional(),
    TYPESAFE_API_KEY: z.string().trim().optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    AUTHENTIK_ID: z.string().optional(),
    AUTHENTIK_SECRET: z.string().optional(),
    AUTHENTIK_ISSUER: z.string().optional(),
    /**
     * Audience for Sign in with Apple identity tokens from the native app: the app's own bundle id.
     * Comma separated to also accept Expo Go's `host.exp.Exponent` locally, which is ignored unless
     * NODE_ENV is development: any Expo Go project can get tokens for it, so never rely on it in
     * production. Apple sign-in is off when unset.
     */
    APPLE_BUNDLE_ID: z.string().optional(),
    /**
     * A Sign in with Apple key, to revoke a user's Apple sign-in when they delete their account.
     * The private key is the .p8 file's contents; literal `\n` are read as newlines. Revoking is
     * skipped when any of these is unset.
     */
    APPLE_TEAM_ID: z.string().optional(),
    APPLE_KEY_ID: z.string().optional(),
    APPLE_PRIVATE_KEY: z.string().optional(),
    // A login for App Store and Play reviewers, who can't receive our emails: requesting a code for
    // REVIEW_LOGIN_EMAIL sends nothing and the code is always REVIEW_LOGIN_CODE (6 characters from
    // the sign-in code alphabet). Normal code expiry and attempt limits still apply.
    REVIEW_LOGIN_EMAIL: z.string().email().optional(),
    REVIEW_LOGIN_CODE: z.string().optional(),
    R2_ACCESS_KEY: z.string().optional(),
    R2_SECRET_KEY: z.string().optional(),
    R2_BUCKET: z.string().optional(),
    R2_URL: z.string().optional(),
    WEB_PUSH_EMAIL: z.string().optional(),
    WEB_PUSH_PRIVATE_KEY: z.string().optional(),
    WEB_PUSH_PUBLIC_KEY: z.string().optional(),
    /** Access token for Expo's enhanced push security, needed once it's turned on for the project. */
    EXPO_ACCESS_TOKEN: z.string().optional(),
    FEEDBACK_EMAIL: z.string().optional(),
    /** Bearer token for the internal admin API under /api/admin. The API is off when unset. */
    RAILWAY_ENVIRONMENT_ID: z.string().optional(),
    ADMIN_API_TOKEN: z.string().min(32).optional(),
    /** Comma-separated emails excluded from new user and API usage counts in admin stats. */
    ADMIN_STATS_EXCLUDE_EMAILS: z.string().optional(),
    DISCORD_WEBHOOK_URL: z.string().optional(),
    ADSENSE_CLIENT: z.string().startsWith('ca-pub-').optional(),
    ADSENSE_FEED_SLOT: z.string().optional(),
    ADSENSE_FEED_LAYOUT_KEY: z.string().optional(),
    ADSENSE_DEMO: z.boolean(),
    /** Don't start the recurring expense runner in this process, e.g. locally or in tests. */
    RECURRING_RUNNER_DISABLED: z.boolean(),
    /** Seconds between recurring expense ticks. Only for local demos, defaults to 5 minutes. */
    RECURRING_RUNNER_INTERVAL_SECONDS: z.coerce.number().int().min(5).optional(),
    /**
     * Umami origin the /stats proxy talks to, server to server. Deliberately Railway's own
     * domain rather than umami.kdawg.dev: that one is proxied by Cloudflare, which would stamp
     * every forwarded hit with `cf-ipcountry` of our server and Umami prefers that header over
     * its GeoIP lookup, putting every visitor in one country.
     */
    UMAMI_UPSTREAM_URL: z.string().url().default('https://umami-production-d4b8.up.railway.app'),
    /**
     * The MCP server's canonical URL, e.g. https://mcp.splitpro.app (served at the root of the MCP
     * host): its OAuth resource identifier, and what the settings page shows. Defaults to
     * NEXTAUTH_URL + /mcp. Any host routed to this app serves /mcp, and mcp.<app host> (or this
     * URL's host) also serves its root; only this URL is advertised.
     */
    MCP_URL: z.string().url().optional(),
    /** Extra origins allowed to call /mcp from a browser, comma separated (e.g. a hosted inspector). */
    MCP_ALLOWED_ORIGINS: z.string().optional(),
    /**
     * The OAuth issuer for MCP clients. Defaults to NEXTAUTH_URL: it must be the app's host, where
     * people are signed in, even when MCP_URL is on another host.
     */
    OAUTH_ISSUER: z.string().url().optional(),
    /** Redirect URIs (comma separated) dynamically registered clients may use, besides the defaults. */
    OAUTH_EXTRA_REDIRECT_URIS: z.string().optional(),
    /** Served as /.well-known/openai-apps-challenge, for OpenAI's domain check. 404 when unset. */
    OPENAI_APPS_CHALLENGE: z.string().optional(),
    /** Served as /.well-known/mcp-registry-auth, for the MCP Registry's domain check. 404 when unset. */
    MCP_REGISTRY_AUTH: z.string().optional(),
    /**
     * A password sign-in (/auth/reviewer) for this one demo account only, for app directory
     * reviewers. Off unless both are set. Make the hash with `pnpm reviewer:hash`; fill the account
     * with `pnpm reviewer:seed`.
     */
    REVIEWER_LOGIN_EMAIL: z.string().email().optional(),
    REVIEWER_LOGIN_PASSWORD_HASH: z.string().optional(),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional(),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    DATABASE_URL:
      process.env.DATABASE_URL ??
      `postgresql://${process.env.POSTGRES_USER}:${process.env.POSTGRES_PASSWORD}@${process.env.POSTGRES_HOST}:${process.env.POSTGRES_PORT}`,
    NODE_ENV: process.env.NODE_ENV,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    NEXTAUTH_URL_INTERNAL: process.env.NEXTAUTH_URL_INTERNAL ?? process.env.NEXTAUTH_URL,
    ENABLE_SENDING_INVITES: process.env.ENABLE_SENDING_INVITES === 'true',
    INVITE_ONLY: process.env.INVITE_ONLY === 'true',
    FROM_EMAIL: process.env.FROM_EMAIL,
    EMAIL_SERVER_HOST: process.env.EMAIL_SERVER_HOST,
    EMAIL_SERVER_PORT: process.env.EMAIL_SERVER_PORT,
    EMAIL_SERVER_USER: process.env.EMAIL_SERVER_USER,
    EMAIL_SERVER_PASSWORD: process.env.EMAIL_SERVER_PASSWORD,
    UNSEND_API_KEY: process.env.UNSEND_API_KEY,
    MONTHLY_SUMMARY_FROM_EMAIL: process.env.MONTHLY_SUMMARY_FROM_EMAIL,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
    TYPESAFE_API_KEY: process.env.TYPESAFE_API_KEY,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    AUTHENTIK_ID: process.env.AUTHENTIK_ID,
    AUTHENTIK_SECRET: process.env.AUTHENTIK_SECRET,
    AUTHENTIK_ISSUER: process.env.AUTHENTIK_ISSUER,
    APPLE_BUNDLE_ID: process.env.APPLE_BUNDLE_ID,
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
    APPLE_KEY_ID: process.env.APPLE_KEY_ID,
    APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY,
    REVIEW_LOGIN_EMAIL: process.env.REVIEW_LOGIN_EMAIL,
    REVIEW_LOGIN_CODE: process.env.REVIEW_LOGIN_CODE,
    R2_ACCESS_KEY: process.env.R2_ACCESS_KEY,
    R2_SECRET_KEY: process.env.R2_SECRET_KEY,
    R2_BUCKET: process.env.R2_BUCKET,
    R2_URL: process.env.R2_URL,
    WEB_PUSH_EMAIL: process.env.WEB_PUSH_EMAIL,
    WEB_PUSH_PRIVATE_KEY: process.env.WEB_PUSH_PRIVATE_KEY,
    WEB_PUSH_PUBLIC_KEY: process.env.WEB_PUSH_PUBLIC_KEY,
    EXPO_ACCESS_TOKEN: process.env.EXPO_ACCESS_TOKEN,
    FEEDBACK_EMAIL: process.env.FEEDBACK_EMAIL,
    RAILWAY_ENVIRONMENT_ID: process.env.RAILWAY_ENVIRONMENT_ID,
    ADMIN_API_TOKEN: process.env.ADMIN_API_TOKEN,
    ADMIN_STATS_EXCLUDE_EMAILS: process.env.ADMIN_STATS_EXCLUDE_EMAILS,
    DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL,
    ADSENSE_CLIENT: process.env.ADSENSE_CLIENT,
    ADSENSE_FEED_SLOT: process.env.ADSENSE_FEED_SLOT,
    ADSENSE_FEED_LAYOUT_KEY: process.env.ADSENSE_FEED_LAYOUT_KEY,
    ADSENSE_DEMO: process.env.ADSENSE_DEMO === 'true',
    RECURRING_RUNNER_DISABLED: process.env.RECURRING_RUNNER_DISABLED === 'true',
    RECURRING_RUNNER_INTERVAL_SECONDS: process.env.RECURRING_RUNNER_INTERVAL_SECONDS,
    UMAMI_UPSTREAM_URL: process.env.UMAMI_UPSTREAM_URL,
    MCP_URL: process.env.MCP_URL,
    MCP_ALLOWED_ORIGINS: process.env.MCP_ALLOWED_ORIGINS,
    OAUTH_ISSUER: process.env.OAUTH_ISSUER,
    OAUTH_EXTRA_REDIRECT_URIS: process.env.OAUTH_EXTRA_REDIRECT_URIS,
    OPENAI_APPS_CHALLENGE: process.env.OPENAI_APPS_CHALLENGE,
    MCP_REGISTRY_AUTH: process.env.MCP_REGISTRY_AUTH,
    REVIEWER_LOGIN_EMAIL: process.env.REVIEWER_LOGIN_EMAIL,
    REVIEWER_LOGIN_PASSWORD_HASH: process.env.REVIEWER_LOGIN_PASSWORD_HASH,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
});
