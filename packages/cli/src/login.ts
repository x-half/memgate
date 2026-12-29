/**
 * memgate-cli login. Default: loopback flow (RFC 8252 + PKCE S256): listen on 127.0.0.1:<random>,
 * open the browser at <server>/cli/authorize, receive a one-time code on /callback, exchange it
 * with the verifier at <server>/cli/token. Fallback (--device, SSH, no display): RFC 8628 device
 * code: show a short code + URL, poll <server>/cli/token until approved.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { hostname, release, userInfo } from 'node:os';
import type { AddressInfo } from 'node:net';
import { VERSION } from './config.js';

export interface TokenResponse {
  access_token: string;
  token_id: string;
  token_name: string;
  server_url: string;
  mcp_url: string;
  account: { login: string | null; name: string | null };
}

export class LoginError extends Error {
  constructor(
    readonly code: 'denied' | 'timeout' | 'expired' | 'server' | 'network',
    message: string,
  ) {
    super(message);
  }
}

export interface LoginIO {
  /** Progress lines for the user (stderr). */
  print: (line: string) => void;
  /** Opens a URL in the user's browser; resolves false when that is not possible. */
  open: (url: string) => Promise<boolean>;
  fetch?: typeof fetch;
}

export const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32)); // 43 chars
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/** This computer's name as the console will show it ("CLI · <name>"). */
export function defaultDeviceName(host: string = hostname(), platform: NodeJS.Platform = process.platform, user?: string): string {
  const h = host.replace(/\.(local|lan|home)$/i, '').trim();
  if (h && !/^(\(none\)|localhost|localhost\.localdomain|ubuntu|debian)$/i.test(h)) return h;
  // Containers and fresh VMs often have no useful hostname: name the OS and the user instead.
  const os = platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : platform;
  let u = user;
  if (u === undefined) {
    try {
      u = userInfo().username;
    } catch {
      u = '';
    }
  }
  return u ? `${os} (${u})` : `${os} computer`;
}
export const CLIENT_NAME = `memgate-cli ${VERSION}`;

/** True when a browser on this machine is unlikely: SSH sessions, CI, Linux without a display. */
export function isHeadless(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return true;
  if (env.CI) return true;
  if (platform === 'linux') {
    const wsl = /microsoft/i.test(release()) || Boolean(env.WSL_DISTRO_NAME);
    if (!wsl && !env.DISPLAY && !env.WAYLAND_DISPLAY) return true;
  }
  return false;
}

/**
 * True when this looks like a throwaway container (hosted AI sandboxes, CI runners): a sign-in
 * saved here is likely gone when the container is recreated. Only used to print a warning.
 */
export function isLikelyEphemeral(
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = existsSync,
  host: string = hostname(),
): boolean {
  if (env.MEMGATE_NO_SANDBOX_WARNING) return false;
  if (env.REMOTE_CONTAINERS || env.CODESPACES || env.DEVCONTAINER) return false; // the user's own dev container
  if (env.KUBERNETES_SERVICE_HOST) return true;
  if (exists('/.dockerenv') || exists('/run/.containerenv')) return true;
  return /^[0-9a-f]{12}$/.test(host);
}

/** Opens the system browser without a shell (no quoting issues with & in URLs). */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (!/^https?:\/\//.test(url)) return Promise.resolve(false);
  const wsl = platform === 'linux' && (/microsoft/i.test(release()) || Boolean(env.WSL_DISTRO_NAME));
  const candidates: [string, string[]][] =
    platform === 'darwin'
      ? [['open', [url]]]
      : platform === 'win32'
        ? [['rundll32', ['url.dll,FileProtocolHandler', url]]]
        : wsl
          ? [
              ['wslview', [url]],
              ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`]],
              ['xdg-open', [url]],
            ]
          : [['xdg-open', [url]]];
  const tryOne = (i: number): Promise<boolean> =>
    new Promise((resolve) => {
      const c = candidates[i];
      if (!c) return resolve(false);
      try {
        const child = spawn(c[0], c[1], { stdio: 'ignore', detached: true, windowsHide: true });
        child.once('error', () => resolve(tryOne(i + 1)));
        child.once('spawn', () => {
          child.unref();
          resolve(true);
        });
      } catch {
        resolve(tryOne(i + 1));
      }
    });
  return tryOne(0);
}

async function postJson(f: typeof fetch, url: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': `memgate-cli/${VERSION}` }, body: JSON.stringify(body) });
  } catch (e) {
    throw new LoginError('network', `cannot reach ${new URL(url).host} (${(e as Error).message})`);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

function asToken(j: Record<string, unknown>): TokenResponse {
  if (typeof j.access_token !== 'string' || !/^mg_sk_[0-9A-Za-z]{20,}$/.test(j.access_token)) throw new LoginError('server', 'unexpected response from the server');
  return j as unknown as TokenResponse;
}

const describeError = (j: Record<string, unknown>, status: number) =>
  `${typeof j.error_description === 'string' ? j.error_description : typeof j.error === 'string' ? j.error : `HTTP ${status}`}`;

export interface LoopbackOptions {
  server: string;
  device?: string;
  timeoutMs?: number;
  /** Do not try to open a browser; only print the URL. */
  noBrowser?: boolean;
  messages: { opening: string; openFailed: string; openManual: string; ifNotOpened: string; waiting: (min: number) => string; remoteHint: string };
}

/** Loopback sign-in. Resolves with the token once the browser approved and the code was exchanged. */
export async function loginLoopback(opts: LoopbackOptions, io: LoginIO): Promise<TokenResponse> {
  const f = io.fetch ?? fetch;
  const server = new URL(opts.server).origin;
  const { verifier, challenge } = pkcePair();
  const state = b64url(randomBytes(24));
  const timeoutMs = opts.timeoutMs ?? 5 * 60_000;
  const done = (status: string) => `${server}/cli/done?status=${status}`;

  let httpServer: Server | undefined;
  try {
    const result = new Promise<TokenResponse>((resolve, reject) => {
      httpServer = createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method !== 'GET' || u.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
          return;
        }
        const got = Buffer.from(u.searchParams.get('state') ?? '');
        const want = Buffer.from(state);
        // Wrong or missing state: not our sign-in (or a forged request). Ignore it and keep waiting.
        if (got.length !== want.length || !timingSafeEqual(got, want)) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('memgate-cli: state mismatch, request ignored');
          return;
        }
        const redirect = (status: string) => res.writeHead(302, { Location: done(status), 'Cache-Control': 'no-store' }).end();
        if (u.searchParams.get('error')) {
          redirect('denied');
          reject(new LoginError('denied', 'cancelled in the browser'));
          return;
        }
        const code = u.searchParams.get('code') ?? '';
        postJson(f, `${server}/cli/token`, { grant_type: 'authorization_code', code, code_verifier: verifier })
          .then(({ status, json }) => {
            if (status !== 200) throw new LoginError('server', describeError(json, status));
            const tok = asToken(json);
            redirect('ok');
            resolve(tok);
          })
          .catch((e) => {
            redirect('error');
            reject(e instanceof LoginError ? e : new LoginError('server', String(e)));
          });
      });
      httpServer.on('error', (e) => reject(new LoginError('network', `cannot listen on 127.0.0.1 (${e.message})`)));
      httpServer.listen(0, '127.0.0.1', async () => {
        const port = (httpServer!.address() as AddressInfo).port;
        const url = new URL(`${server}/cli/authorize`);
        url.searchParams.set('port', String(port));
        url.searchParams.set('state', state);
        url.searchParams.set('code_challenge', challenge);
        url.searchParams.set('code_challenge_method', 'S256');
        url.searchParams.set('device', opts.device ?? defaultDeviceName());
        url.searchParams.set('client', CLIENT_NAME);
        const opened = opts.noBrowser ? false : await io.open(url.toString());
        if (opened) {
          io.print(opts.messages.opening);
          io.print(opts.messages.ifNotOpened);
        } else {
          io.print(opts.noBrowser ? opts.messages.openManual : opts.messages.openFailed);
        }
        io.print(`  ${url.toString()}`);
        io.print('');
        io.print(opts.messages.waiting(Math.round(timeoutMs / 60_000)));
        io.print(opts.messages.remoteHint);
      });
    });
    result.catch(() => {}); // a late rejection after a timeout must not crash the process
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LoginError('timeout', 'timed out')), timeoutMs);
    });
    try {
      return await Promise.race([result, timeout]);
    } finally {
      clearTimeout(timer);
    }
  } finally {
    // Give the browser's redirect a moment to flush before closing.
    await new Promise((r) => setTimeout(r, 50));
    httpServer?.close();
    httpServer?.closeAllConnections?.();
  }
}

export interface DeviceOptions {
  server: string;
  device?: string;
  /** Try to open the verification page on this machine as a convenience. */
  tryOpen?: boolean;
  sleep?: (ms: number) => Promise<void>;
  messages: { deviceOpen: string; deviceEnter: string; deviceDirect: string; waiting: (min: number) => string };
}

/** Device-code sign-in (RFC 8628). */
export async function loginDevice(opts: DeviceOptions, io: LoginIO): Promise<TokenResponse> {
  const f = io.fetch ?? fetch;
  const server = new URL(opts.server).origin;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const start = await postJson(f, `${server}/cli/device/code`, { device: opts.device ?? defaultDeviceName(), client: CLIENT_NAME });
  if (start.status !== 200) throw new LoginError('server', describeError(start.json, start.status));
  const d = start.json as { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string; expires_in: number; interval: number };
  io.print(opts.messages.deviceOpen);
  io.print(`  ${d.verification_uri}`);
  io.print('');
  io.print(`${opts.messages.deviceEnter}  ${d.user_code}`);
  io.print('');
  io.print(`${opts.messages.deviceDirect} ${d.verification_uri_complete}`);
  if (opts.tryOpen) await io.open(d.verification_uri_complete);
  io.print(opts.messages.waiting(Math.round(d.expires_in / 60)));
  let interval = Math.max(1, d.interval || 5) * 1000;
  const deadline = Date.now() + d.expires_in * 1000;
  while (Date.now() < deadline) {
    await sleep(interval);
    const { status, json } = await postJson(f, `${server}/cli/token`, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: d.device_code });
    if (status === 200) return asToken(json);
    const err = json.error;
    if (err === 'authorization_pending') continue;
    if (err === 'slow_down') {
      interval += 5000;
      continue;
    }
    if (err === 'access_denied') throw new LoginError('denied', 'cancelled in the browser');
    if (err === 'expired_token') throw new LoginError('expired', 'the code expired');
    throw new LoginError('server', describeError(json, status));
  }
  throw new LoginError('expired', 'the code expired');
}
