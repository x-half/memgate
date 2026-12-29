/**
 * MemGate Worker: one Worker serves
 *   /mcp                     remote MCP (Streamable HTTP), Bearer mg_sk_ tokens or OAuth access tokens
 *   /authorize /token /register /.well-known/*   OAuth 2.1 (workers-oauth-provider)
 *   /auth/*                  console sign-in (GitHub OAuth; dev login only on localhost)
 *   /api/*                   console REST API (read-only memories + account management)
 *   /cli/*, /device          memgate-cli sign-in (loopback PKCE + device code), whoami, logout
 *   everything else          the console SPA (Workers static assets)
 */
import { AuthorizationError, CimdFetchError, OAuthError, OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { agentGuide } from './agentGuide';
import { authRoutes } from './auth/routes';
import { loadSession, type AppEnv } from './auth/session';
import { cliRoutes } from './cli/routes';
import { api } from './console/api';
import { pickLang, renderConsent, renderConsentError } from './console/consent';
import { renderLegal, type LegalPage } from './console/legal';
import type { AuthProps, Env } from './env';
import { randomBase62, TOKEN_RE } from './lib/crypto';
import { LIMITS } from './lib/limits';
import { handleMcpRequest } from './mcp/handler';
import { ipKey } from './lib/ratelimit';
import { cleanupExpired, oauthRowLive, rateLimitHit, RepoError, resolveBearerToken, TokenRepo } from './repo';

export const SCOPES = ['memory'];

const app = new Hono<AppEnv>();

app.route('/auth', authRoutes);
app.route('/api', api);
app.route('/', cliRoutes);

app.get('/healthz', (c) => c.json({ ok: true }));

// Public, token-free setup guide for AIs ("read <url>/agent.md and set yourself up").
const guideResponse = (env: Env, type: string, head: boolean) =>
  new Response(head ? null : agentGuide(env.PUBLIC_URL), {
    headers: {
      'Content-Type': `${type}; charset=utf-8`,
      'Cache-Control': 'public, max-age=600, s-maxage=3600',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
for (const [path, type] of [
  ['/agent.md', 'text/markdown'],
  ['/agent.txt', 'text/plain'],
] as const) {
  app.on(['GET', 'HEAD'], path, (c) => guideResponse(c.env, type, c.req.method === 'HEAD'));
}

// ---------------------------------------------------------------------------
// OAuth consent (the authorize endpoint is ours; the provider validates everything)

/**
 * CSP source for the client's redirect target. Chrome applies form-action to the redirect that
 * follows the consent POST, so the client's callback (http://127.0.0.1:<port> for Codex and other
 * local apps, https://claude.ai/…, cursor://…) has to be allowed or "Allow" silently does nothing.
 */
export function redirectFormSource(redirectUri: string | undefined): string {
  if (!redirectUri) return '';
  try {
    const u = new URL(redirectUri);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    return /^[a-z][a-z0-9+.-]*:$/i.test(u.protocol) ? u.protocol : '';
  } catch {
    return '';
  }
}

function consentHeaders(nonce: string, extra?: Headers, redirectUri?: string) {
  const h = new Headers(extra);
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  const target = redirectFormSource(redirectUri);
  const formAction = target ? `'self' ${target}` : "'self'";
  h.set('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; font-src 'self'; img-src 'self' https://avatars.githubusercontent.com; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`);
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('X-Content-Type-Options', 'nosniff');
  return h;
}

function langHref(url: URL, lang: 'zh' | 'en') {
  const u = new URL(url);
  u.searchParams.set('ui_lang', lang === 'zh' ? 'en' : 'zh');
  return u.pathname + u.search;
}

app.get('/authorize', async (c) => {
  const url = new URL(c.req.url);
  const lang = pickLang(url, getCookie(c, 'mg_lang'), c.req.header('Accept-Language'));
  const nonce = randomBase62(22);
  const session = await loadSession(c);
  const oauth = c.env.OAUTH_PROVIDER;
  try {
    const authReq = await oauth.parseAuthRequest(c.req.raw);
    // OAuth 2.1 / MCP authorization: PKCE for every client, confidential ones included (the
    // provider library only enforces it for public clients).
    if (!authReq.codeChallenge) {
      throw new AuthorizationError('invalid_request', { description: lang === 'zh' ? '缺少 PKCE（code_challenge）。' : 'PKCE (code_challenge) is required.' });
    }
    if (!session) {
      // Sign in to the console first, then come back to this exact authorization request.
      return c.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
    }
    const details = await oauth.describeConsent(authReq);
    const consent = await oauth.beginConsent(authReq);
    const html = renderConsent({ lang, details, handle: consent.handle, user: session.user, nonce, langHref: langHref(url, lang) });
    return new Response(html, { headers: consentHeaders(nonce, consent.headers, authReq.redirectUri) });
  } catch (e) {
    return consentFailure(e, lang, nonce, url);
  }
});

app.post('/authorize', async (c) => {
  const url = new URL(c.req.url);
  const lang = pickLang(url, getCookie(c, 'mg_lang'), c.req.header('Accept-Language'));
  const nonce = randomBase62(22);
  const oauth = c.env.OAUTH_PROVIDER;
  const session = await loadSession(c);
  try {
    const form = await c.req.formData();
    const handle = String(form.get('handle') ?? '');
    if (!session) {
      return new Response(renderConsentError(lang, lang === 'zh' ? '登录已失效，请重新从 AI 应用发起连接。' : 'Your session expired. Start connecting again from the AI app.', nonce, langHref(url, lang)), {
        status: 401,
        headers: consentHeaders(nonce),
      });
    }
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(c.req.raw, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const approved = await oauth.approveConsent(c.req.raw, handle, { scope: SCOPES });
    const client = await oauth.lookupClient(approved.request.clientId);
    const clientName = (client?.clientName || approved.request.clientId).slice(0, 64);
    const row = await new TokenRepo(c.env.DB, session.user.id).upsertOAuth(approved.request.clientId, clientName);
    const props: AuthProps = { userId: session.user.id, tokenId: row.id, kind: 'oauth', epoch: row.grant_epoch };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: session.user.id,
      metadata: { tokenId: row.id, clientName },
      scope: SCOPES,
      props,
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    return consentFailure(e, lang, nonce, url);
  }
});

function consentFailure(e: unknown, lang: 'zh' | 'en', nonce: string, url: URL): Response {
  if (e instanceof RepoError && e.code === 'limit') {
    const message =
      lang === 'zh'
        ? `每个账号最多 ${LIMITS.activeTokensPerUser} 个有效的令牌和授权。请先在「访问令牌」页面撤销不再使用的。`
        : `An account can have at most ${LIMITS.activeTokensPerUser} active tokens and authorizations. Revoke unused ones on the Access tokens page first.`;
    return new Response(renderConsentError(lang, message, nonce, langHref(url, lang)), { status: 400, headers: consentHeaders(nonce) });
  }
  if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
  if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
    const message =
      e instanceof AuthorizationError
        ? e.description || (lang === 'zh' ? '授权请求无效或已过期。' : 'The authorization request is invalid or has expired.')
        : lang === 'zh'
          ? '无法验证该应用的元数据。'
          : 'This app could not be verified.';
    return new Response(renderConsentError(lang, message, nonce, langHref(url, lang)), { status: 400, headers: consentHeaders(nonce) });
  }
  throw e;
}

// Public policy pages (privacy, terms, support): server-rendered so they read without JavaScript.
for (const page of ['privacy', 'terms', 'support'] as const satisfies readonly LegalPage[]) {
  app.on(['GET', 'HEAD'], `/${page}`, (c) => {
    const url = new URL(c.req.url);
    // Policy pages default to English for clients that send no language (reviewers, crawlers).
    const al = c.req.header('Accept-Language')?.trim() ?? '';
    const lang = pickLang(url, getCookie(c, 'mg_lang'), /^zh\b/i.test(al) ? al : 'en');
    const nonce = randomBase62(22);
    const html = renderLegal(page, lang, c.env.PUBLIC_URL, nonce, langHref(url, lang));
    return new Response(c.req.method === 'HEAD' ? null : html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        Vary: 'Accept-Language, Cookie',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; font-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    });
  });
}

/** Domain verification for the OpenAI plugin directory: the exact token as plain text, set in KV. */
export const OPENAI_CHALLENGE_KEY = 'cfg:openai_apps_challenge';
app.on(['GET', 'HEAD'], '/.well-known/openai-apps-challenge', async (c) => {
  const token = (await c.env.OAUTH_KV.get(OPENAI_CHALLENGE_KEY))?.trim();
  if (!token) return c.text('Not found', 404);
  return new Response(c.req.method === 'HEAD' ? null : token, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
});

// Anything else: the SPA (static assets with SPA fallback).
// Unknown discovery documents (openid-configuration, …) must 404, not fall through to the SPA:
// OAuth clients that probe them treat an HTML 200 as a broken server.
app.all('/.well-known/*', (c) => c.json({ error: 'not_found' }, 404));
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  console.error('unhandled', err);
  return c.json({ error: 'internal', message: 'Internal error' }, 500);
});

// ---------------------------------------------------------------------------
// OAuth provider (built per PUBLIC_URL, since the resource URL is part of its config)

let provider: OAuthProvider<Env> | null = null;
let providerUrl = '';

function getProvider(env: Env): OAuthProvider<Env> {
  if (provider && providerUrl === env.PUBLIC_URL) return provider;
  const resource = `${env.PUBLIC_URL}/mcp`;
  provider = new OAuthProvider<Env>({
    apiRoute: '/mcp',
    apiHandler: {
      fetch(request: Request, env: Env, ctx: ExecutionContext) {
        return handleMcpRequest(request, env, ctx, (ctx as unknown as { props: AuthProps }).props);
      },
    },
    defaultHandler: { fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, env, ctx) },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    scopesSupported: SCOPES,
    resourceMetadata: {
      resource,
      authorization_servers: [env.PUBLIC_URL],
      bearer_methods_supported: ['header'],
      resource_name: 'MemGate',
    },
    clientIdMetadataDocumentEnabled: true,
    // Every code exchange and refresh re-checks the console row: a grant whose row was revoked
    // (or re-authorized after a revocation) can never mint tokens again. invalid_grant also makes
    // the provider revoke the grant, which does not depend on the eventually consistent grant listing.
    tokenExchangeCallback: async ({ props, env }) => {
      const p = props as AuthProps | undefined;
      if (!p || p.kind !== 'oauth') return;
      const row = await new TokenRepo(env.DB, p.userId).get(p.tokenId);
      if (!oauthRowLive(row, p)) throw new OAuthError('invalid_grant', { description: 'This authorization was revoked in MemGate.' });
    },
    // mg_sk_ agent tokens: validated against the hash in D1. Never forwarded anywhere.
    resolveExternalToken: async ({ token, env }) => {
      if (!TOKEN_RE.test(token)) return null;
      const row = await resolveBearerToken(env.DB, token);
      if (!row) return null;
      const props: AuthProps = { userId: row.user_id, tokenId: row.id, kind: 'bearer' };
      return { props, audience: resource };
    },
  });
  providerUrl = env.PUBLIC_URL;
  return provider;
}

const GH_SECRET_KEY = 'cfg:github_client_secret';
let cachedGithubSecret: string | undefined;

/** One-time setup: store the GitHub OAuth client secret in KV after checking it with GitHub. */
async function setupGithubSecret(request: Request, env: Env): Promise<Response> {
  const nonce = request.headers.get('X-Setup-Nonce') ?? '';
  if (!env.SETUP_NONCE || request.method !== 'POST' || nonce.length < 32 || nonce !== env.SETUP_NONCE) return new Response('Not found', { status: 404 });
  const secret = (request.headers.get('X-GitHub-Secret') ?? '').trim();
  if (!env.GITHUB_CLIENT_ID || !/^[0-9a-f]{40}$/i.test(secret)) return Response.json({ ok: false, error: 'bad_input' }, { status: 400 });
  // Valid client credentials answer 404 for an unknown token; wrong credentials answer 401.
  const check = await fetch(`https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${secret}`)}`, Accept: 'application/vnd.github+json', 'User-Agent': 'MemGate', 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: 'gho_' + '0'.repeat(36) }),
  });
  if (check.status === 401) return Response.json({ ok: false, error: 'github_rejected_credentials' }, { status: 401 });
  await env.OAUTH_KV.put(GH_SECRET_KEY, secret);
  cachedGithubSecret = secret;
  return Response.json({ ok: true, github_check: check.status });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.PUBLIC_URL) return new Response('PUBLIC_URL is not configured', { status: 500 });
    const url = new URL(request.url);
    if (url.pathname === '/auth/setup-github') return setupGithubSecret(request, env);
    if (!env.GITHUB_CLIENT_SECRET && env.GITHUB_CLIENT_ID) {
      // Hosted instance: the client secret can live in KV (written once via /auth/setup-github).
      cachedGithubSecret ??= (await env.OAUTH_KV.get(GH_SECRET_KEY)) ?? undefined;
      if (cachedGithubSecret) env = { ...env, GITHUB_CLIENT_SECRET: cachedGithubSecret };
    }
    // Legacy *.workers.dev host: send browsers and OAuth discovery to the canonical domain.
    // /mcp keeps answering there so existing bearer-token configs don't break.
    const canonical = new URL(env.PUBLIC_URL);
    if (url.hostname.endsWith('.workers.dev') && url.hostname !== canonical.hostname && !url.pathname.startsWith('/mcp') && (request.method === 'GET' || request.method === 'HEAD')) {
      return Response.redirect(`${canonical.origin}${url.pathname}${url.search}`, 301);
    }
    if (url.pathname === '/.well-known/oauth-protected-resource' && (request.method === 'GET' || request.method === 'HEAD')) {
      // Root-level protected resource metadata for clients that probe the origin (RFC 9728 §3);
      // the provider itself serves the path-specific /.well-known/oauth-protected-resource/mcp.
      return Response.json(
        { resource: `${env.PUBLIC_URL}/mcp`, authorization_servers: [env.PUBLIC_URL], scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: 'MemGate' },
        { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' } },
      );
    }
    if (request.method === 'POST' && url.pathname === '/register') {
      // Dynamic client registration is unauthenticated: cap it per client IP.
      const rl = await rateLimitHit(env.DB, `dcr:${ipKey(request.headers.get('CF-Connecting-IP'))}`, LIMITS.registrationsPerHourPerIp, 3600_000);
      if (!rl.ok) {
        return Response.json(
          { error: 'access_denied', error_description: 'Too many client registrations from this address; try again later' },
          { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } },
        );
      }
    }
    return getProvider(env).fetch(request, env, ctx);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await cleanupExpired(env.DB);
        const p = getProvider(env);
        const cursor = (await env.OAUTH_KV.get('purge-cursor')) ?? undefined;
        const r = await p.purgeExpiredData(env, { batchSize: 100, cursor });
        if (r.cursor) await env.OAUTH_KV.put('purge-cursor', r.cursor);
        else await env.OAUTH_KV.delete('purge-cursor');
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
