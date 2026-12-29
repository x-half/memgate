import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { REVIEW_EMAIL, SAMPLE_MEMORIES } from '../src/auth/review';
import { sha256Hex } from '../src/lib/crypto';
import { TOOLS } from '../src/mcp/tools';

const BASE = 'http://localhost:8787';
const fetchW = (path: string, init?: RequestInit) => (exports as unknown as { default: Fetcher }).default.fetch(`${BASE}${path}`, init);
const kv = (env as unknown as { OAUTH_KV: KVNamespace }).OAUTH_KV;
const PASSWORD = 'review-pass-0123456789-abcdef';

function reviewLogin(email: string, password: string, opts: { origin?: string | null; ip?: string; next?: string } = {}) {
  const body = new URLSearchParams({ email, password, next: opts.next ?? '/dashboard' });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': opts.ip ?? '203.0.113.10' };
  if (opts.origin !== null) headers.Origin = opts.origin ?? BASE;
  return fetchW('/auth/review', { method: 'POST', headers, body, redirect: 'manual' });
}

describe('policy pages', () => {
  for (const page of ['privacy', 'terms', 'support']) {
    it(`/${page} renders in English by default and Chinese on request`, async () => {
      const en = await fetchW(`/${page}`);
      expect(en.status).toBe(200);
      expect(en.headers.get('Content-Type')).toContain('text/html');
      const html = await en.text();
      expect(html).toContain('<html lang="en">');
      expect(html).toContain('https://github.com/x-half/memgate/issues');
      expect(html).toContain('href="/privacy"');
      const zh = await fetchW(`/${page}`, { headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      expect(await zh.text()).toContain('<html lang="zh-CN">');
      const q = await fetchW(`/${page}?ui_lang=zh`);
      expect(await q.text()).toContain('<html lang="zh-CN">');
    });
  }
  it('privacy names what is stored and that it is not sold', async () => {
    const html = await (await fetchW('/privacy')).text();
    for (const s of ['Cloudflare', 'SHA-256', 'Audit log', 'do not sell', 'Export']) expect(html).toContain(s);
    expect(await (await fetchW('/terms')).text()).toContain('not affiliated with or endorsed by OpenAI');
  });
});

describe('openai apps challenge', () => {
  it('404s while unset, then serves the exact token as plain text', async () => {
    await kv.delete('cfg:openai_apps_challenge');
    expect((await fetchW('/.well-known/openai-apps-challenge')).status).toBe(404);
    await kv.put('cfg:openai_apps_challenge', 'tok_abc123\n');
    const r = await fetchW('/.well-known/openai-apps-challenge');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toContain('text/plain');
    expect(await r.text()).toBe('tok_abc123');
    // Other unknown discovery documents still 404.
    expect((await fetchW('/.well-known/openid-configuration')).status).toBe(404);
    await kv.delete('cfg:openai_apps_challenge');
  });
});

describe('tool annotations', () => {
  it('every tool declares title and explicit read/destructive/open-world hints', () => {
    for (const t of TOOLS) {
      const a = t.annotations as Record<string, unknown>;
      expect(typeof t.title).toBe('string');
      expect(a.title).toBe(t.title);
      for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) expect(typeof a[k]).toBe('boolean');
      expect(a.openWorldHint).toBe(false);
      const read = ['memory_brief', 'memory_search', 'memory_read_topic'].includes(t.name);
      expect(a.readOnlyHint).toBe(read);
      expect(a.destructiveHint).toBe(!read);
    }
  });
});

describe('review sign-in', () => {
  it('is disabled (404, not advertised) without a configured password', async () => {
    await kv.delete('cfg:review_password_sha256');
    expect((await reviewLogin(REVIEW_EMAIL, PASSWORD)).status).toBe(404);
    const cfg = (await (await fetchW('/api/config')).json()) as { reviewLogin: boolean };
    expect(cfg.reviewLogin).toBe(false);
  });

  describe('when configured', () => {
    beforeAll(async () => {
      await kv.put('cfg:review_password_sha256', await sha256Hex(PASSWORD));
    });

    it('is advertised in /api/config', async () => {
      const cfg = (await (await fetchW('/api/config')).json()) as { reviewLogin: boolean };
      expect(cfg.reviewLogin).toBe(true);
    });

    it('refuses cross-origin or Origin-less posts', async () => {
      expect((await reviewLogin(REVIEW_EMAIL, PASSWORD, { origin: 'https://evil.example', ip: '203.0.113.20' })).status).toBe(403);
      expect((await reviewLogin(REVIEW_EMAIL, PASSWORD, { origin: null, ip: '203.0.113.20' })).status).toBe(403);
    });

    it('rejects a wrong password or another email without a session', async () => {
      for (const [e, p] of [
        [REVIEW_EMAIL, PASSWORD + 'x'],
        ['someone@example.com', PASSWORD],
      ] as const) {
        const r = await reviewLogin(e, p, { ip: '203.0.113.30' });
        expect(r.status).toBe(303);
        expect(r.headers.get('Location')).toContain('error=review_failed');
        expect(r.headers.get('Set-Cookie')).toBeNull();
      }
    });

    it('rate-limits attempts per IP', async () => {
      let last: Response | null = null;
      for (let i = 0; i < 11; i++) last = await reviewLogin(REVIEW_EMAIL, 'wrong-password-123', { ip: '203.0.113.40' });
      expect(last!.headers.get('Location')).toContain('error=rate_limited');
      // Even the right password is refused while limited.
      const r = await reviewLogin(REVIEW_EMAIL, PASSWORD, { ip: '203.0.113.40' });
      expect(r.headers.get('Location')).toContain('error=rate_limited');
    });

    it('signs into the demo account, seeds the sample memories and resets them on the next sign-in', async () => {
      const r = await reviewLogin(` ${REVIEW_EMAIL.toUpperCase()} `, PASSWORD, { ip: '203.0.113.50', next: '/authorize?x=1' });
      expect(r.status).toBe(303);
      expect(r.headers.get('Location')).toBe('/authorize?x=1');
      const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
      const me = (await (await fetchW('/api/me', { headers: { Cookie: cookie } })).json()) as { csrfToken: string; user: { login: string } };
      expect(JSON.stringify(me)).toContain('memgate-reviewer');
      const list = async () => (await (await fetchW('/api/memories?limit=100', { headers: { Cookie: cookie } })).json()) as { memories: { id: string; title: string }[] };
      const first = await list();
      expect(first.memories.map((m) => m.title).sort()).toEqual(SAMPLE_MEMORIES.map((m) => m.title).sort());
      // The reviewer deletes one; signing in again restores the full sample set.
      const del = await fetchW(`/api/memories/${first.memories[0]!.id}`, { method: 'DELETE', headers: { Cookie: cookie, 'X-CSRF-Token': me.csrfToken, Origin: BASE } });
      expect(del.status).toBe(200);
      expect((await list()).memories.length).toBe(SAMPLE_MEMORIES.length - 1);
      const again = await reviewLogin(REVIEW_EMAIL, PASSWORD, { ip: '203.0.113.51' });
      const cookie2 = again.headers.get('Set-Cookie')!.split(';')[0]!;
      const after = (await (await fetchW('/api/memories?limit=100', { headers: { Cookie: cookie2 } })).json()) as { memories: unknown[] };
      expect(after.memories.length).toBe(SAMPLE_MEMORIES.length);
    });
  });
});
