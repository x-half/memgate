/**
 * Stored sign-in: ~/.config/memgate/credentials.json ($XDG_CONFIG_HOME/memgate on Linux,
 * %APPDATA%\memgate on Windows; MEMGATE_CONFIG_DIR overrides). The directory is created 0700 and
 * the file written 0600, atomically (temp file + rename). One entry per MemGate server origin.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface StoredCredential {
  /** Server origin, e.g. https://mem.halfxai.com */
  server: string;
  mcp_url: string;
  token: string;
  token_id: string;
  token_name: string;
  account?: { login: string | null; name: string | null };
  created_at: string;
}

export interface CredentialsFile {
  version: 1;
  /** Origin used when no URL is given. */
  default?: string;
  servers: Record<string, StoredCredential>;
}

type Env = Record<string, string | undefined>;

export function configDir(env: Env = process.env, platform: NodeJS.Platform = process.platform, home: string = homedir()): string {
  if (env.MEMGATE_CONFIG_DIR) return env.MEMGATE_CONFIG_DIR;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'memgate');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'memgate');
}

export const credentialsPath = (env: Env = process.env, platform: NodeJS.Platform = process.platform, home?: string) => join(configDir(env, platform, home), 'credentials.json');

const empty = (): CredentialsFile => ({ version: 1, servers: {} });

export function readCredentials(path: string = credentialsPath()): CredentialsFile {
  if (!existsSync(path)) return empty();
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as CredentialsFile;
    if (!v || typeof v !== 'object' || typeof v.servers !== 'object' || v.servers === null) return empty();
    return { version: 1, default: v.default, servers: v.servers };
  } catch {
    return empty();
  }
}

function writeFile600(path: string, data: string) {
  const dir = join(path, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* not ours to change (e.g. a shared parent); the file itself is still 0600 */
  }
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  chmodSync(path, 0o600);
}

export function saveCredential(cred: StoredCredential, path: string = credentialsPath()): void {
  const file = readCredentials(path);
  file.servers[cred.server] = cred;
  file.default = cred.server;
  writeFile600(path, JSON.stringify(file, null, 2) + '\n');
}

/** Removes one server's entry (the file is deleted when nothing is left). Returns the removed entry. */
export function removeCredential(server: string, path: string = credentialsPath()): StoredCredential | null {
  const file = readCredentials(path);
  const gone = file.servers[server] ?? null;
  if (!gone) return null;
  delete file.servers[server];
  const rest = Object.keys(file.servers);
  if (!rest.length) {
    rmSync(path, { force: true });
    return gone;
  }
  if (file.default === server) file.default = rest[0];
  writeFile600(path, JSON.stringify(file, null, 2) + '\n');
  return gone;
}

/** The entry for `server` (an origin), or the default entry when no server is given. */
export function findCredential(file: CredentialsFile, server?: string): StoredCredential | null {
  if (server) return file.servers[server] ?? null;
  if (file.default && file.servers[file.default]) return file.servers[file.default]!;
  const first = Object.values(file.servers)[0];
  return first ?? null;
}
