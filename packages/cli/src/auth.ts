/** Which token and endpoint the bridge and commands use: explicit token first, then the stored sign-in. */
import type { CliConfig } from './config.js';
import { credentialsPath, findCredential, readCredentials, type StoredCredential } from './credentials.js';

export interface ResolvedAuth {
  url: string;
  token: string;
  source: 'env' | 'stored';
  stored?: StoredCredential;
}

export function resolveAuth(config: Pick<CliConfig, 'url' | 'token' | 'urlExplicit'>, path: string = credentialsPath()): ResolvedAuth | null {
  if (config.token) return { url: config.url, token: config.token, source: 'env' };
  const file = readCredentials(path);
  const entry = findCredential(file, config.urlExplicit ? new URL(config.url).origin : undefined);
  if (!entry || !/^mg_sk_[0-9A-Za-z]{20,}$/.test(entry.token)) return null;
  return { url: config.urlExplicit ? config.url : entry.mcp_url, token: entry.token, source: 'stored', stored: entry };
}

export class NotSignedInError extends Error {
  constructor() {
    super('not signed in');
  }
}
