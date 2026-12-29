import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  ASSETS: Fetcher;
  /** Injected by OAuthProvider into the default handler. */
  OAUTH_PROVIDER: OAuthHelpers;
  /** Canonical public origin, e.g. https://memgate.example.workers.dev (no trailing slash). */
  PUBLIC_URL: string;
  /** GitHub OAuth App credentials (Worker secrets). */
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  /** One-time nonce that enables POST /auth/setup-github (stores the GitHub client secret in KV). Unset = route disabled. */
  SETUP_NONCE?: string;
  /** Set to "1" ONLY in local development to enable /auth/dev. Never in production. */
  DEV_LOGIN?: string;
  /**
   * App-review sign-in password (>= 16 chars). Unset (and no cfg:review_password_sha256 in KV) =
   * /auth/review disabled. See auth/review.ts.
   */
  REVIEW_PASSWORD?: string;
  /** Optional link shown on the site. */
  REPO_URL?: string;
  /**
   * Workers Rate Limiting bindings (no D1 writes). Optional: when absent (older deployments,
   * self-hosters who removed them) the D1 fixed-window counter is used instead.
   */
  RL_TOKEN_WRITE?: RateLimit;
  RL_TOKEN_READ?: RateLimit;
  RL_USER_WRITE?: RateLimit;
  RL_INIT?: RateLimit;
}

/** What an authenticated /mcp request carries (from the mg_sk_ resolver or the OAuth grant). */
export interface AuthProps {
  userId: string;
  tokenId: string;
  kind: 'bearer' | 'oauth';
  /** OAuth only: agent_tokens.grant_epoch when the grant was issued (absent on older grants = 0). */
  epoch?: number;
}
