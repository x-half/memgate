import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createBridge } from '../src/bridge';
import { setup, type Runtime } from '../src/commands';
import { saveCredential } from '../src/credentials';
import { M } from '../src/i18n';
import { claudeDesktopConfig, codexBlock, detectClients, planClaudeCode, planCodex, planJsonClient, splitCodexToml, stdioEntry, type SetupCtx } from '../src/setup';

const URL_ = 'https://mem.halfxai.com/mcp';
const home = () => mkdtempSync(join(tmpdir(), 'mg-home-'));
const ctxFor = (h: string, over: Partial<SetupCtx> = {}): SetupCtx => ({
  home: h,
  platform: 'linux',
  env: {},
  mcpUrl: URL_,
  customUrl: false,
  oauth: false,
  which: () => null,
  run: () => ({ status: 1, stdout: '', stderr: 'not found' }),
  now: () => new Date('2026-12-29T01:00:00Z'),
  ...over,
});
const backups = (dir: string) => readdirSync(dir).filter((f) => f.includes('.memgate-backup-'));

describe('JSON clients (Cursor / Claude Desktop / Windsurf / Gemini CLI)', () => {
  it('adds memgate next to other servers and settings, backs up first, and is idempotent', () => {
    const h = home();
    const dir = join(h, '.cursor');
    mkdirSync(dir);
    const file = join(dir, 'mcp.json');
    writeFileSync(file, JSON.stringify({ mcpServers: { github: { command: 'gh-mcp', env: { X: '1' } } }, theme: 'dark' }, null, 4));
    const ctx = ctxFor(h);
    const p = planJsonClient(ctx, 'cursor', 'Cursor', file, stdioEntry(ctx));
    expect(p.state).toBe('add');
    const { backup } = p.apply();
    expect(backup && existsSync(backup)).toBe(true);
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    expect(doc.theme).toBe('dark');
    expect(doc.mcpServers.github).toEqual({ command: 'gh-mcp', env: { X: '1' } });
    expect(doc.mcpServers.memgate).toEqual({ command: 'npx', args: ['-y', 'memgate-cli'] });
    expect(JSON.stringify(doc)).not.toContain('mg_sk_');
    const again = planJsonClient(ctx, 'cursor', 'Cursor', file, stdioEntry(ctx));
    expect(again.state).toBe('configured');
    again.apply();
    expect(backups(dir)).toHaveLength(1);
  });

  it('replaces an older token-based memgate entry', () => {
    const h = home();
    const file = join(h, 'mcp.json');
    writeFileSync(file, JSON.stringify({ mcpServers: { memgate: { url: URL_, headers: { Authorization: 'Bearer mg_sk_' + 'x'.repeat(43) } } } }));
    const ctx = ctxFor(h);
    const p = planJsonClient(ctx, 'cursor', 'Cursor', file, stdioEntry(ctx));
    expect(p.state).toBe('replace');
    p.apply();
    expect(readFileSync(file, 'utf8')).not.toContain('mg_sk_');
  });

  it('creates a missing file, and never touches invalid JSON', () => {
    const h = home();
    const ctx = ctxFor(h);
    const fresh = join(h, 'new', 'settings.json');
    planJsonClient(ctx, 'gemini', 'Gemini CLI', fresh, stdioEntry(ctx)).apply();
    expect(JSON.parse(readFileSync(fresh, 'utf8')).mcpServers.memgate.command).toBe('npx');
    const bad = join(h, 'bad.json');
    writeFileSync(bad, '{ // comments are not JSON\n "mcpServers": {} }');
    const p = planJsonClient(ctx, 'gemini', 'Gemini CLI', bad, stdioEntry(ctx));
    expect(p.state).toBe('invalid');
    p.apply();
    expect(readFileSync(bad, 'utf8')).toContain('// comments');
  });

  it('uses cmd /c on Windows and passes a custom server via MEMGATE_URL', () => {
    expect(stdioEntry({ platform: 'win32', customUrl: false, mcpUrl: URL_ })).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', 'memgate-cli'] });
    expect(stdioEntry({ platform: 'darwin', customUrl: true, mcpUrl: 'https://self.example/mcp' })).toEqual({ command: 'npx', args: ['-y', 'memgate-cli'], env: { MEMGATE_URL: 'https://self.example/mcp' } });
  });

  it('finds Claude Desktop per OS', () => {
    expect(claudeDesktopConfig({ home: '/Users/u', platform: 'darwin', env: {} })).toBe('/Users/u/Library/Application Support/Claude/claude_desktop_config.json');
    expect(claudeDesktopConfig({ home: '/home/u', platform: 'linux', env: {} })).toBe('/home/u/.config/Claude/claude_desktop_config.json');
    expect(claudeDesktopConfig({ home: 'C:\\Users\\u', platform: 'win32', env: { APPDATA: '/appdata' } })).toBe(join('/appdata', 'Claude', 'claude_desktop_config.json'));
  });
});

describe('Codex config.toml', () => {
  const existing = `model = "gpt-5.5"

[mcp_servers.context7]
command = "npx"
args = ["-y", "@upstash/context7-mcp"]

[mcp_servers.memgate]
url = "${URL_}"
http_headers = { Authorization = "Bearer mg_sk_${'q'.repeat(43)}" }

[mcp_servers.memgate.env]
FOO = "bar"

# profiles
[profiles.fast]
model = "gpt-5.5-mini"
`;

  it('appends a [mcp_servers.memgate] table to an existing file and is idempotent', () => {
    const h = home();
    mkdirSync(join(h, '.codex'));
    const file = join(h, '.codex', 'config.toml');
    writeFileSync(file, 'model = "gpt-5.5"\n\n[mcp_servers.context7]\ncommand = "npx"\n');
    const p = planCodex(ctxFor(h));
    expect(p.state).toBe('add');
    p.apply();
    const out = readFileSync(file, 'utf8');
    expect(out).toContain('[mcp_servers.context7]\ncommand = "npx"');
    expect(out).toContain('[mcp_servers.memgate]\ncommand = "npx"\nargs = ["-y", "memgate-cli"]');
    expect(out).toContain('startup_timeout_sec = 30');
    expect(planCodex(ctxFor(h)).state).toBe('configured');
  });

  it('replaces the whole memgate table (sub-tables included) and keeps everything around it', () => {
    const h = home();
    mkdirSync(join(h, '.codex'));
    const file = join(h, '.codex', 'config.toml');
    writeFileSync(file, existing);
    const p = planCodex(ctxFor(h));
    expect(p.state).toBe('replace');
    p.apply();
    const out = readFileSync(file, 'utf8');
    expect(out).not.toContain('mg_sk_');
    expect(out).not.toContain('FOO = "bar"');
    expect(out).toContain('[mcp_servers.context7]');
    expect(out).toContain('# profiles\n[profiles.fast]\nmodel = "gpt-5.5-mini"');
    expect(out.match(/\[mcp_servers\.memgate\]/g)).toHaveLength(1);
    expect(planCodex(ctxFor(h)).state).toBe('configured');
    expect(backups(join(h, '.codex'))).toHaveLength(1);
  });

  it('refuses inline forms it cannot rewrite safely, and supports --oauth', () => {
    expect(splitCodexToml('[mcp_servers]\nmemgate = { url = "x" }\n').inline).toBe(true);
    const h = home();
    mkdirSync(join(h, '.codex'));
    writeFileSync(join(h, '.codex', 'config.toml'), 'mcp_servers.memgate = { url = "x" }\n');
    expect(planCodex(ctxFor(h)).state).toBe('invalid');
    expect(codexBlock({ platform: 'linux', customUrl: false, mcpUrl: URL_, oauth: true })).toBe(`[mcp_servers.memgate]\nurl = "${URL_}"\n`);
  });
});

describe('Claude Code', () => {
  it('adds through `claude mcp add --scope user … -- npx -y memgate-cli` and recognises its own entry', () => {
    const calls: string[][] = [];
    let installed = false;
    const ctx = ctxFor(home(), {
      which: (c) => (c === 'claude' ? '/usr/bin/claude' : null),
      run: (_c, args) => {
        calls.push(args);
        if (args[1] === 'get') return installed ? { status: 0, stdout: 'memgate:\n  Command: npx\n  Args: -y memgate-cli', stderr: '' } : { status: 1, stdout: '', stderr: 'No MCP server found' };
        if (args[1] === 'add') installed = true;
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    const p = planClaudeCode(ctx)!;
    expect(p.state).toBe('add');
    p.apply();
    expect(calls.at(-1)).toEqual(['mcp', 'add', '--scope', 'user', 'memgate', '--', 'npx', '-y', 'memgate-cli']);
    expect(planClaudeCode(ctx)!.state).toBe('configured');
  });

  it('--oauth uses the remote URL; an old header entry is replaced', () => {
    const calls: string[][] = [];
    const ctx = ctxFor(home(), {
      oauth: true,
      which: () => '/usr/bin/claude',
      run: (_c, args) => {
        calls.push(args);
        if (args[1] === 'get') return { status: 0, stdout: `memgate:\n  Type: http\n  URL: ${URL_}\n  Headers: Authorization: Bearer mg_sk_…`, stderr: '' };
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    const p = planClaudeCode(ctx)!;
    expect(p.state).toBe('replace');
    p.apply();
    expect(calls).toContainEqual(['mcp', 'remove', 'memgate', '--scope', 'user']);
    expect(calls.at(-1)).toEqual(['mcp', 'add', '--transport', 'http', '--scope', 'user', 'memgate', URL_]);
  });
});

describe('detectClients', () => {
  it('lists only what is installed', () => {
    const h = home();
    mkdirSync(join(h, '.cursor'));
    mkdirSync(join(h, '.codeium', 'windsurf'), { recursive: true });
    expect(detectClients(ctxFor(h)).map((p) => p.id)).toEqual(['cursor', 'windsurf']);
  });
});

describe('setup command', () => {
  const runtime = (h: string, over: Partial<Runtime> = {}): Runtime & { lines: string[] } => {
    const lines: string[] = [];
    const credPath = join(h, 'cfg', 'credentials.json');
    saveCredential({ server: 'https://mem.halfxai.com', mcp_url: URL_, token: 'mg_sk_' + 'k'.repeat(43), token_id: 't', token_name: 'CLI · box', created_at: '' }, credPath);
    return {
      lines,
      out: (l) => lines.push(l),
      lang: M.en,
      credPath,
      io: { print: (l) => lines.push(l), open: async () => false },
      isTTY: false,
      ask: async () => false,
      setupCtx: () => ctxFor(h),
      fetch: (async () => new Response(JSON.stringify({ account: { login: 'half', name: null }, token: { id: 't', name: 'CLI · box', prefix: 'mg_sk_kkkk' }, stats: { active: 3, archived: 0, topics: 2 } }), { status: 200 })) as typeof fetch,
      ...over,
    };
  };
  const opts = { url: URL_, urlExplicit: false, device: false, noBrowser: false, yes: false, oauth: false };

  it('without --yes in a non-interactive shell only shows the plan', async () => {
    const h = home();
    mkdirSync(join(h, '.cursor'));
    const rt = runtime(h);
    const r = await setup(opts, rt);
    expect(r.applied).toHaveLength(0);
    expect(existsSync(join(h, '.cursor', 'mcp.json'))).toBe(false);
    expect(rt.lines.join('\n')).toContain('--yes');
  });

  it('--yes applies every detected client, reports restarts and the live check, never prints the token', async () => {
    const h = home();
    mkdirSync(join(h, '.cursor'));
    mkdirSync(join(h, '.codex'));
    const rt = runtime(h);
    const r = await setup({ ...opts, yes: true }, rt);
    expect(r.applied.map((p) => p.id)).toEqual(['cursor', 'codex']);
    const text = rt.lines.join('\n');
    expect(text).toContain('Signed in as @half');
    expect(text).toContain('Restart Cursor, Codex');
    expect(text).toContain('3 memories, 2 topics');
    expect(text).not.toContain('mg_sk_k');
    const second = await setup({ ...opts, yes: true }, runtime(h));
    expect(second.applied).toHaveLength(0);
  });

  it('asks per client in a terminal', async () => {
    const h = home();
    mkdirSync(join(h, '.cursor'));
    mkdirSync(join(h, '.codex'));
    const asked: string[] = [];
    const rt = runtime(h, { isTTY: true, ask: async (q) => (asked.push(q), q.includes('Cursor')) });
    const r = await setup(opts, rt);
    expect(asked).toHaveLength(2);
    expect(r.applied.map((p) => p.id)).toEqual(['cursor']);
  });
});

describe('bridge without a sign-in', () => {
  it('answers tools/list with an MCP error telling the user to run login', async () => {
    const bridge = createBridge({ url: URL_, check: false, tokenFromArgv: false, urlExplicit: false }, () => null);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await bridge.start(a);
    const client = new Client({ name: 'Claude Desktop', version: '1' });
    await client.connect(b);
    await expect(client.listTools()).rejects.toThrow(/memgate-cli login/);
    const call = await client.callTool({ name: 'memory_brief', arguments: {} });
    expect(call.isError).toBe(true);
    expect(JSON.stringify(call.content)).toMatch(/memgate-cli login/);
    await client.close();
    await bridge.close();
  });
});
