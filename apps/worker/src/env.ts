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
  /** Set to "1" ONLY in local development to enable /auth/dev. Never in production. */
  DEV_LOGIN?: string;
  /** Optional link shown on the site. */
  REPO_URL?: string;
}

/** What an authenticated /mcp request carries (from the mg_sk_ resolver or the OAuth grant). */
export interface AuthProps {
  userId: string;
  tokenId: string;
  kind: 'bearer' | 'oauth';
  /** OAuth only: agent_tokens.grant_epoch when the grant was issued (absent on older grants = 0). */
  epoch?: number;
}
