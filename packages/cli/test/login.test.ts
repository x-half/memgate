import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { b64url, defaultDeviceName, isHeadless, LoginError, loginDevice, loginLoopback } from '../src/login';
import { M } from '../src/i18n';

const TOKEN = 'mg_sk_' + 'T'.repeat(43);
const tokenBody = { access_token: TOKEN, token_id: 'tok_x', token_name: 'CLI · box', server_url: '', mcp_url: '', account: { login: 'half', name: null } };

let server: Server | undefined;
afterEach(() => server?.close());

/** A tiny fake MemGate: /cli/token checks PKCE against the challenge the "browser" saw. */
async function fakeMemGate(handler: (path: string, body: Record<string, unknown>) => { status: number; json: unknown }) {
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const r = handler(req.url ?? '', data ? JSON.parse(data) : {});
      res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

const quiet = { print: () => {} };

describe('loopback login', () => {
  it('opens the authorize URL, ignores a wrong state, exchanges the code with the PKCE verifier', async () => {
    let challenge = '';
    const base = await fakeMemGate((path, body) => {
      if (path === '/cli/token') {
        const ok = body.grant_type === 'authorization_code' && body.code === 'CODE123' && b64url(createHash('sha256').update(String(body.code_verifier)).digest()) === challenge;
        return ok ? { status: 200, json: tokenBody } : { status: 400, json: { error: 'invalid_grant' } };
      }
      return { status: 404, json: {} };
    });
    const browserHits: number[] = [];
    const tok = await loginLoopback(
      { server: base, device: 'box', messages: M.en },
      {
        ...quiet,
        open: async (url) => {
          const u = new URL(url);
          expect(u.pathname).toBe('/cli/authorize');
          expect(u.searchParams.get('code_challenge_method')).toBe('S256');
          expect(u.searchParams.get('device')).toBe('box');
          expect(u.searchParams.get('client')).toMatch(/^memgate-cli \d/);
          challenge = u.searchParams.get('code_challenge')!;
          const port = u.searchParams.get('port');
          const state = u.searchParams.get('state')!;
          setTimeout(async () => {
            const forged = await fetch(`http://127.0.0.1:${port}/callback?code=EVIL&state=wrong`, { redirect: 'manual' });
            browserHits.push(forged.status);
            const real = await fetch(`http://127.0.0.1:${port}/callback?code=CODE123&state=${state}`, { redirect: 'manual' });
            browserHits.push(real.status);
            expect(real.headers.get('location')).toBe(`${base}/cli/done?status=ok`);
          }, 10);
          return true;
        },
      },
    );
    expect(tok.access_token).toBe(TOKEN);
    expect(browserHits).toEqual([400, 302]);
  });

  it('reports a cancel in the browser as denied', async () => {
    const base = await fakeMemGate(() => ({ status: 404, json: {} }));
    const p = loginLoopback(
      { server: base, messages: M.en },
      {
        ...quiet,
        open: async (url) => {
          const u = new URL(url);
          setTimeout(() => fetch(`http://127.0.0.1:${u.searchParams.get('port')}/callback?error=access_denied&state=${u.searchParams.get('state')}`, { redirect: 'manual' }), 10);
          return true;
        },
      },
    );
    await expect(p).rejects.toMatchObject({ code: 'denied' });
  });

  it('a refused exchange (e.g. reused code) fails the login and sends the browser to the error page', async () => {
    const base = await fakeMemGate(() => ({ status: 400, json: { error: 'invalid_grant', error_description: 'Unknown, used or expired code' } }));
    let location = '';
    const p = loginLoopback(
      { server: base, messages: M.en },
      {
        ...quiet,
        open: async (url) => {
          const u = new URL(url);
          setTimeout(async () => {
            const r = await fetch(`http://127.0.0.1:${u.searchParams.get('port')}/callback?code=X&state=${u.searchParams.get('state')}`, { redirect: 'manual' });
            location = r.headers.get('location') ?? '';
          }, 10);
          return true;
        },
      },
    );
    await expect(p).rejects.toThrow(/Unknown, used or expired code/);
    await new Promise((r) => setTimeout(r, 30));
    expect(location).toMatch(/status=error$/);
  });

  it('times out when nobody approves, and prints the URL when no browser opens', async () => {
    const base = await fakeMemGate(() => ({ status: 404, json: {} }));
    const lines: string[] = [];
    await expect(loginLoopback({ server: base, timeoutMs: 100, messages: M.en }, { print: (l) => lines.push(l), open: async () => false })).rejects.toBeInstanceOf(LoginError);
    expect(lines.some((l) => l.includes('/cli/authorize?port='))).toBe(true);
    expect(lines.join('\n')).toContain(M.en.openFailed);
  });
});

describe('device login', () => {
  it('shows the code, polls through pending and slow_down, then returns the token', async () => {
    let polls = 0;
    const base = await fakeMemGate((path) => {
      if (path === '/cli/device/code') return { status: 200, json: { device_code: 'D', user_code: 'BCDF-GHJK', verification_uri: 'https://x/device', verification_uri_complete: 'https://x/device?code=BCDF-GHJK', expires_in: 600, interval: 5 } };
      polls++;
      if (polls === 1) return { status: 400, json: { error: 'authorization_pending' } };
      if (polls === 2) return { status: 400, json: { error: 'slow_down' } };
      return { status: 200, json: tokenBody };
    });
    const lines: string[] = [];
    const waits: number[] = [];
    const tok = await loginDevice({ server: base, messages: M.zh, sleep: async (ms) => void waits.push(ms) }, { print: (l) => lines.push(l), open: async () => true });
    expect(tok.access_token).toBe(TOKEN);
    expect(lines.join('\n')).toContain('BCDF-GHJK');
    expect(waits).toEqual([5000, 5000, 10000]);
  });

  it('denied and expired end the login', async () => {
    for (const [error, code] of [
      ['access_denied', 'denied'],
      ['expired_token', 'expired'],
    ]) {
      const base = await fakeMemGate((path) =>
        path === '/cli/device/code'
          ? { status: 200, json: { device_code: 'D', user_code: 'BCDF-GHJK', verification_uri: 'u', verification_uri_complete: 'u', expires_in: 600, interval: 5 } }
          : { status: 400, json: { error } },
      );
      await expect(loginDevice({ server: base, messages: M.en, sleep: async () => {} }, { ...quiet, open: async () => false })).rejects.toMatchObject({ code });
      server!.close();
    }
  });
});

describe('headless detection', () => {
  it('uses the device flow over SSH, in CI and on Linux without a display', () => {
    expect(isHeadless({ SSH_CONNECTION: '1 2 3 4' }, 'darwin')).toBe(true);
    expect(isHeadless({ CI: 'true' }, 'darwin')).toBe(true);
    expect(isHeadless({}, 'darwin')).toBe(false);
    expect(isHeadless({ DISPLAY: ':0' }, 'linux')).toBe(false);
    expect(isHeadless({}, 'win32')).toBe(false);
  });
});

describe('device name', () => {
  it('uses the hostname, or the OS and user when the hostname says nothing', () => {
    expect(defaultDeviceName('half-MacBook-Pro.local', 'darwin', 'half')).toBe('half-MacBook-Pro');
    expect(defaultDeviceName('(none)', 'linux', 'sandbox')).toBe('Linux (sandbox)');
    expect(defaultDeviceName('', 'win32', '')).toBe('Windows computer');
    expect(defaultDeviceName('localhost', 'darwin', 'u')).toBe('Mac (u)');
  });
});

import { isLikelyEphemeral } from '../src/login.js';
describe('isLikelyEphemeral', () => {
  const none = () => false;
  it('flags docker / podman / k8s / container-id hostnames', () => {
    expect(isLikelyEphemeral({}, (p) => p === '/.dockerenv', 'mac')).toBe(true);
    expect(isLikelyEphemeral({}, (p) => p === '/run/.containerenv', 'mac')).toBe(true);
    expect(isLikelyEphemeral({ KUBERNETES_SERVICE_HOST: '10.0.0.1' }, none, 'mac')).toBe(true);
    expect(isLikelyEphemeral({}, none, '32eef8d25b32')).toBe(true);
  });
  it('stays quiet on normal machines, dev containers and when silenced', () => {
    expect(isLikelyEphemeral({}, none, 'halfs-MacBook-Pro')).toBe(false);
    expect(isLikelyEphemeral({ REMOTE_CONTAINERS: 'true' }, () => true, '32eef8d25b32')).toBe(false);
    expect(isLikelyEphemeral({ MEMGATE_NO_SANDBOX_WARNING: '1' }, () => true, '32eef8d25b32')).toBe(false);
  });
});
