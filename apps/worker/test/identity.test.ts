import { env, exports } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { combineIdentity, isPlaceholderName, parseAgent, resolveIdentity } from '../src/mcp/identity';

const BASE = 'http://localhost:8787';
const fetchW = (path: string, init?: RequestInit) => (exports as unknown as { default: Fetcher }).default.fetch(`${BASE}${path}`, init);
const DB = (env as unknown as { DB: D1Database }).DB;

async function login(name: string) {
  const r = await fetchW(`/auth/dev?login=${name}`, { redirect: 'manual' });
  const cookie = r.headers.get('Set-Cookie')!.split(';')[0]!;
  const me = (await (await fetchW('/api/me', { headers: { Cookie: cookie } })).json()) as { csrfToken: string };
  return { cookie, csrf: me.csrfToken };
}
async function createToken(l: { cookie: string; csrf: string }, name: string): Promise<string> {
  const r = await fetchW('/api/tokens', {
    method: 'POST',
    headers: { Cookie: l.cookie, 'X-CSRF-Token': l.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  return ((await r.json()) as { token: string }).token;
}
const rpc = (token: string, body: unknown, headers: Record<string, string> = {}) =>
  fetchW('/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });
type ToolRes = { result: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> } };
const call = async (token: string, name: string, args: unknown, headers: Record<string, string> = {}, meta?: Record<string, unknown>) =>
  (await (
    await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } }, headers)
  ).json()) as ToolRes;
async function init(token: string, clientInfo?: Record<string, unknown>) {
  const r = await rpc(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, ...(clientInfo ? { clientInfo } : {}) } });
  const body = (await r.json()) as { result: { instructions: string } };
  return { sid: r.headers.get('Mcp-Session-Id')!, instructions: body.result.instructions };
}
const sourceOf = async (id: string) => (await DB.prepare(`SELECT source_agent FROM memories WHERE id = ?`).bind(id).first<{ source_agent: string }>())!.source_agent;

describe('identity rules (unit)', () => {
  it('rejects placeholder names case-insensitively', () => {
    for (const n of ['unknown', 'UNKNOWN', 'Client', 'mcp', 'Test', 'none', 'NULL', '', '   ', 'unknown (token cli)', '<your product name>']) {
      expect(isPlaceholderName(n), n).toBe(true);
    }
    for (const n of ['Claude', 'Cursor', 'claude-code', 'Pickle', 'ChatGPT', '通义千问']) expect(isPlaceholderName(n), n).toBe(false);
  });

  it('validates the agent argument', () => {
    expect(parseAgent(undefined)).toEqual({ ok: true, agent: null, placeholder: false });
    expect(parseAgent('  Claude   Code ')).toEqual({ ok: true, agent: 'Claude Code', placeholder: false });
    expect(parseAgent('Kimi·助手 v2.1_beta-3')).toMatchObject({ ok: true, agent: 'Kimi·助手 v2.1_beta-3' });
    expect(parseAgent('   ')).toEqual({ ok: true, agent: null, placeholder: true });
    expect(parseAgent('Unknown')).toEqual({ ok: true, agent: null, placeholder: true });
    expect(parseAgent('a'.repeat(40))).toMatchObject({ ok: true });
    expect(parseAgent('a'.repeat(41)).ok).toBe(false);
    expect(parseAgent('Claude\u0000').ok).toBe(false);
    expect(parseAgent('Claude\nCode').ok).toBe(false);
    expect(parseAgent('Cl\u200Baude').ok).toBe(false);
    // A literal "<your product name>" (or anything in angle brackets) is a placeholder, never stored.
    expect(parseAgent('<script>')).toEqual({ ok: true, agent: null, placeholder: true });
    expect(parseAgent('a<b').ok).toBe(false);
    expect(parseAgent('Claude/Code').ok).toBe(false);
    expect(parseAgent('-Claude').ok).toBe(false);
    expect(parseAgent(42).ok).toBe(false);
  });

  it('combines client and agent: same product → agent spelling, different → "client · agent"', () => {
    expect(combineIdentity('claude-code', 'Claude Code')).toBe('Claude Code');
    expect(combineIdentity('Cursor', 'cursor')).toBe('cursor');
    expect(combineIdentity('cursor-vscode', 'Cursor')).toBe('Cursor');
    expect(combineIdentity('mcp-remote', 'Pickle')).toBe('mcp-remote · Pickle');
    expect(combineIdentity('Claude Code', null)).toBe('Claude Code');
    expect(combineIdentity(null, 'Pickle')).toBe('Pickle');
    expect(combineIdentity(null, null)).toBeNull();
    expect([...combineIdentity('x'.repeat(60), 'Pickle')!].length).toBe(64);
  });

  it('resolves in priority order: session clientInfo, then _meta clientInfo, then the OAuth client', () => {
    expect(resolveIdentity({ sessionClient: 'Claude Code', metaClient: 'Other', oauthClient: 'Claude' })).toBe('Claude Code');
    expect(resolveIdentity({ sessionClient: '', metaClient: 'Zed', oauthClient: null })).toBe('Zed');
    expect(resolveIdentity({ sessionClient: 'unknown', metaClient: null, oauthClient: 'Claude' })).toBe('Claude');
    expect(resolveIdentity({ sessionClient: 'test', metaClient: 'mcp' })).toBeNull();
    expect(resolveIdentity({ metaAgent: 'Pickle' })).toBe('Pickle');
    expect(resolveIdentity({ argAgent: 'Codex', metaAgent: 'Pickle' })).toBe('Codex');
  });
});

describe('identity over MCP', () => {
  let tok: string;
  let user: { cookie: string; csrf: string };
  beforeAll(async () => {
    user = await login('ident');
    tok = await createToken(user, '通用令牌');
  });

  it('allows reads without any identity', async () => {
    expect((await call(tok, 'memory_brief', {})).result.isError).toBeUndefined();
    expect((await call(tok, 'memory_search', { query: 'x' })).result.isError).toBeUndefined();
    expect((await call(tok, 'memory_read_topic', { topic: 'x' })).result.isError).toBeUndefined();
    // Reads accept the agent argument too.
    expect((await call(tok, 'memory_brief', { agent: 'Claude' })).result.isError).toBeUndefined();
  });

  it('refuses writes without identity with a fix-it message, and nothing is stored', async () => {
    const r = await call(tok, 'memory_upsert', { topic: 'ident', title: 'a', content: 'b' });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0]!.text).toContain('agent: "<你的产品名');
    expect(r.result.content[0]!.text).toContain('Retry this call with the argument agent');
    expect(r.result.structuredContent).toEqual({ error: 'agent_required' });
    const ph = await call(tok, 'memory_upsert', { topic: 'ident', title: 'a', content: 'b', agent: 'unknown' });
    expect(ph.result.isError).toBe(true);
    expect(ph.result.content[0]!.text).toContain('占位名');
    const ar = await call(tok, 'memory_archive', { id: 'mem_0000000000000000000000' });
    expect(ar.result.isError).toBe(true);
    expect(ar.result.content[0]!.text).toContain('MemGate 需要知道');
    const n = await DB.prepare(`SELECT COUNT(*) AS n FROM memories WHERE topic = 'ident'`).first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  it('refuses a malformed agent argument as a tool error', async () => {
    const r = await call(tok, 'memory_upsert', { topic: 'ident', title: 'a', content: 'b', agent: 'x'.repeat(41) });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0]!.text).toMatch(/at most 40/);
    const c = await call(tok, 'memory_upsert', { topic: 'ident', title: 'a', content: 'b', agent: 'Bad\u0007Name' });
    expect(c.result.content[0]!.text).toMatch(/control/);
  });

  it('records the agent argument as the source', async () => {
    const r = await call(tok, 'memory_upsert', { topic: 'ident', title: 'agent-arg', content: 'b', agent: '  Pickle ' });
    expect(r.result.isError).toBeUndefined();
    expect(await sourceOf(r.result.structuredContent!.id as string)).toBe('Pickle');
    const audit = await DB.prepare(`SELECT client_name FROM audit_logs WHERE memory_id = ?`).bind(r.result.structuredContent!.id).first<{ client_name: string }>();
    expect(audit!.client_name).toBe('Pickle');
  });

  it('uses the session clientInfo, combined with a different agent', async () => {
    const { sid } = await init(tok, { name: 'claude-code', version: '2.0.0' });
    const h = { 'Mcp-Session-Id': sid, 'MCP-Protocol-Version': '2025-06-18' };
    const a = await call(tok, 'memory_upsert', { topic: 'ident', title: 'session', content: 'b' }, h);
    expect(await sourceOf(a.result.structuredContent!.id as string)).toBe('claude-code');
    const b = await call(tok, 'memory_upsert', { topic: 'ident', title: 'same', content: 'b', agent: 'Claude Code' }, h);
    expect(await sourceOf(b.result.structuredContent!.id as string)).toBe('Claude Code');
    const c = await call(tok, 'memory_upsert', { topic: 'ident', title: 'diff', content: 'b', agent: 'Pickle' }, h);
    expect(await sourceOf(c.result.structuredContent!.id as string)).toBe('claude-code · Pickle');
  });

  it('does not accept a placeholder clientInfo from initialize', async () => {
    const { sid } = await init(tok, { name: 'Test', version: '1' });
    const r = await call(tok, 'memory_upsert', { topic: 'ident', title: 'ph', content: 'b' }, { 'Mcp-Session-Id': sid, 'MCP-Protocol-Version': '2025-06-18' });
    expect(r.result.isError).toBe(true);
    const { sid: none } = await init(tok);
    const r2 = await call(tok, 'memory_upsert', { topic: 'ident', title: 'ph', content: 'b' }, { 'Mcp-Session-Id': none, 'MCP-Protocol-Version': '2025-06-18' });
    expect(r2.result.isError).toBe(true);
  });

  it('accepts _meta.clientInfo and _meta.agent on a single call', async () => {
    const a = await call(tok, 'memory_upsert', { topic: 'ident', title: 'meta-ci', content: 'b' }, {}, { clientInfo: { name: 'Windsurf' } });
    expect(await sourceOf(a.result.structuredContent!.id as string)).toBe('Windsurf');
    const b = await call(tok, 'memory_upsert', { topic: 'ident', title: 'meta-agent', content: 'b' }, {}, { agent: 'Gemini CLI' });
    expect(await sourceOf(b.result.structuredContent!.id as string)).toBe('Gemini CLI');
  });

  it('carries the usage rules in initialize instructions', async () => {
    const { instructions } = await init(tok, { name: 'Claude Code', version: '1' });
    expect(instructions).toContain('memory_brief');
    expect(instructions).toContain('memory_search');
    expect(instructions).toContain('agent: "<your product name>"');
    expect(instructions).toContain('memory_archive');
    expect(instructions).toMatch(/Never store secrets/);
    expect(instructions).toContain('/agent.md');
  });

  it('lists every tool with an agent property', async () => {
    const list = (await (await rpc(tok, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()) as {
      result: { tools: { name: string; inputSchema: { properties: Record<string, { maxLength?: number }> } }[] };
    };
    for (const t of list.result.tools) expect(t.inputSchema.properties.agent?.maxLength, t.name).toBe(40);
  });

  it('shows which AIs used each token in the console', async () => {
    const r = (await (await fetchW('/api/tokens', { headers: { Cookie: user.cookie } })).json()) as { tokens: { name: string; clients: { name: string }[] }[] };
    const names = r.tokens.find((t) => t.name === '通用令牌')!.clients.map((c) => c.name);
    for (const n of ['Pickle', 'claude-code', 'Claude Code', 'claude-code · Pickle', 'Windsurf', 'Gemini CLI']) expect(names, n).toContain(n);
    expect(names.length).toBeLessThanOrEqual(6);
    expect(names.some((n) => /unknown|^test$/i.test(n))).toBe(false);
  });
});

describe('/agent.md', () => {
  it('serves the public setup guide without a token, cacheable', async () => {
    const r = await fetchW('/agent.md');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(r.headers.get('Cache-Control')).toMatch(/public/);
    const md = await r.text();
    expect(md).toContain('/mcp');
    expect(md).toContain('claude mcp add');
    expect(md).toContain('npx -y memgate-cli setup --yes');
    expect(md).toContain('memory_upsert');
    expect(md).toContain('agent:');
    expect(md).not.toMatch(/mg_sk_[0-9A-Za-z]{43}/);
    const txt = await fetchW('/agent.txt');
    expect(txt.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(await txt.text()).toBe(md);
    const head = await fetchW('/agent.md', { method: 'HEAD' });
    expect(head.status).toBe(200);
  });
});
