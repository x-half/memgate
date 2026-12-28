/**
 * memgate-cli setup: detect the AI tools installed on this computer and add MemGate to each,
 * with consent. Every local client gets the stdio bridge (`npx -y memgate-cli`), which reads the
 * token from the credentials file, so no config file ever contains the token. With --oauth,
 * clients that do MCP OAuth themselves (Claude Code, Cursor, Codex) get the remote URL instead.
 * Existing files are backed up before the first change, unrelated settings are never touched,
 * and running setup twice changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

export type ClientId = 'claude-code' | 'cursor' | 'codex' | 'claude-desktop' | 'windsurf' | 'gemini';

export interface SetupCtx {
  home: string;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  /** MCP endpoint, e.g. https://mem.halfxai.com/mcp */
  mcpUrl: string;
  /** True when mcpUrl is not the package default (then MEMGATE_URL is written for stdio entries). */
  customUrl: boolean;
  oauth: boolean;
  which: (cmd: string) => string | null;
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string; stderr: string };
  now?: () => Date;
}

export type PlanState = 'configured' | 'add' | 'replace' | 'invalid';

export interface Plan {
  id: ClientId;
  name: string;
  /** Where the config lives (shown to the user). */
  where: string;
  state: PlanState;
  /** Why it cannot be edited (state invalid). */
  reason?: 'invalid_json' | 'inline_toml' | 'command_failed';
  /** Applies the change; returns the backup path when one was made. */
  apply: () => { backup?: string };
}

export function defaultCtx(mcpUrl: string, customUrl: boolean, oauth: boolean): SetupCtx {
  return {
    home: homedir(),
    platform: process.platform,
    env: process.env,
    mcpUrl,
    customUrl,
    oauth,
    which: (cmd) => whichSync(cmd, process.env, process.platform),
    run: (cmd, args) => {
      const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', timeout: 60_000 });
      return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? (r.error ? String(r.error.message) : '') };
    },
  };
}

export function whichSync(cmd: string, env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null {
  const exts = platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, cmd + ext.toLowerCase());
      const P = join(dir, cmd + ext);
      for (const candidate of [p, P]) {
        try {
          if (statSync(candidate).isFile()) return candidate;
        } catch {
          /* keep looking */
        }
      }
    }
  }
  return null;
}

/** The stdio entry every JSON client gets. On Windows npx is a .cmd, so it runs through cmd /c. */
export function stdioEntry(ctx: Pick<SetupCtx, 'platform' | 'customUrl' | 'mcpUrl'>): Record<string, unknown> {
  const base = ctx.platform === 'win32' ? { command: 'cmd', args: ['/c', 'npx', '-y', 'memgate-cli'] } : { command: 'npx', args: ['-y', 'memgate-cli'] };
  return ctx.customUrl ? { ...base, env: { MEMGATE_URL: ctx.mcpUrl } } : base;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');

function backupFile(path: string, now: Date): string {
  let target = `${path}.memgate-backup-${stamp(now)}`;
  for (let i = 1; existsSync(target); i++) target = `${path}.memgate-backup-${stamp(now)}-${i}`;
  copyFileSync(path, target);
  return target;
}

/** Atomic write that keeps the original file mode. */
function writeKeepingMode(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true });
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
  const tmp = `${path}.memgate-${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode });
  renameSync(tmp, path);
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** Plan for a JSON file with a top-level "mcpServers" map (Cursor, Claude Desktop, Windsurf, Gemini CLI). */
export function planJsonClient(ctx: SetupCtx, id: ClientId, name: string, path: string, entry: Record<string, unknown>): Plan {
  const exists = existsSync(path);
  let doc: Record<string, unknown> = {};
  if (exists) {
    const raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    if (raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        doc = parsed as Record<string, unknown>;
      } catch {
        return { id, name, where: path, state: 'invalid', reason: 'invalid_json', apply: () => ({}) };
      }
    }
  }
  const servers = doc.mcpServers;
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers))) {
    return { id, name, where: path, state: 'invalid', reason: 'invalid_json', apply: () => ({}) };
  }
  const current = (servers as Record<string, unknown> | undefined)?.memgate;
  const state: PlanState = current === undefined ? 'add' : stableJson(current) === stableJson(entry) ? 'configured' : 'replace';
  return {
    id,
    name,
    where: path,
    state,
    apply: () => {
      if (state === 'configured') return {};
      const backup = exists ? backupFile(path, ctx.now?.() ?? new Date()) : undefined;
      const next = { ...doc, mcpServers: { ...((servers as Record<string, unknown>) ?? {}), memgate: entry } };
      writeKeepingMode(path, JSON.stringify(next, null, 2) + '\n');
      return { backup };
    },
  };
}

// ---------------------------------------------------------------------------
// Codex: ~/.codex/config.toml ([mcp_servers.memgate] table). No TOML library: the memgate table
// (and its sub-tables) is located by its headers and replaced as a whole; nothing else is touched.

const tomlStr = (s: string) => JSON.stringify(s); // TOML basic strings share JSON's escapes for our values

export function codexBlock(ctx: Pick<SetupCtx, 'platform' | 'customUrl' | 'mcpUrl' | 'oauth'>): string {
  if (ctx.oauth) return `[mcp_servers.memgate]\nurl = ${tomlStr(ctx.mcpUrl)}\n`;
  const e = stdioEntry(ctx) as { command: string; args: string[]; env?: Record<string, string> };
  let s = `[mcp_servers.memgate]\ncommand = ${tomlStr(e.command)}\nargs = [${e.args.map(tomlStr).join(', ')}]\n# first run downloads memgate-cli via npx\nstartup_timeout_sec = 30\n`;
  if (e.env) s += `\n[mcp_servers.memgate.env]\n${Object.entries(e.env).map(([k, v]) => `${k} = ${tomlStr(v)}`).join('\n')}\n`;
  return s;
}

const HEADER_RE = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/;
const isMemgateTable = (name: string) => /^mcp_servers\s*\.\s*("memgate"|'memgate'|memgate)(\s*\..*)?$/.test(name);

/** Splits config.toml into [before, memgate block, after]; null block when absent. */
export function splitCodexToml(text: string): { before: string; block: string | null; after: string; inline: boolean } {
  const lines = text.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = HEADER_RE.exec(lines[i]!);
    if (!m) continue;
    if (start < 0 && isMemgateTable(m[1]!)) start = i;
    else if (start >= 0 && !isMemgateTable(m[1]!)) {
      end = i;
      break;
    }
  }
  // Inline forms we will not rewrite: `mcp_servers.memgate = {…}` or `memgate = {…}` under [mcp_servers].
  let inline = /^\s*mcp_servers\s*\.\s*["']?memgate["']?\s*=/m.test(text);
  let inServers = false;
  for (const l of lines) {
    const m = HEADER_RE.exec(l);
    if (m) inServers = m[1]!.trim() === 'mcp_servers';
    else if (inServers && /^\s*["']?memgate["']?\s*=/.test(l)) inline = true;
  }
  if (start < 0) return { before: text, block: null, after: '', inline };
  // Keep trailing blank lines / comments that precede the next table with the next table.
  let blockEnd = end;
  while (blockEnd - 1 > start && /^\s*(#.*)?$/.test(lines[blockEnd - 1]!)) blockEnd--;
  return {
    before: lines.slice(0, start).join('\n'),
    block: lines.slice(start, blockEnd).join('\n'),
    after: lines.slice(blockEnd).join('\n'),
    inline,
  };
}

const normToml = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .join('\n');

export function planCodex(ctx: SetupCtx): Plan {
  const dir = ctx.env.CODEX_HOME || join(ctx.home, '.codex');
  const path = join(dir, 'config.toml');
  const exists = existsSync(path);
  const text = exists ? readFileSync(path, 'utf8') : '';
  const want = codexBlock(ctx);
  const parts = splitCodexToml(text);
  const name = 'Codex';
  if (parts.inline && parts.block === null) return { id: 'codex', name, where: path, state: 'invalid', reason: 'inline_toml', apply: () => ({}) };
  const state: PlanState = parts.block === null ? 'add' : normToml(parts.block) === normToml(want) ? 'configured' : 'replace';
  return {
    id: 'codex',
    name,
    where: path,
    state,
    apply: () => {
      if (state === 'configured') return {};
      const backup = exists ? backupFile(path, ctx.now?.() ?? new Date()) : undefined;
      let out: string;
      if (parts.block === null) {
        const base = text.replace(/\s*$/, '');
        out = (base ? `${base}\n\n` : '') + want;
      } else {
        const before = parts.before.replace(/\s*$/, '');
        const after = parts.after.replace(/^\s*/, '');
        out = (before ? `${before}\n\n` : '') + want + (after ? `\n${after}` : '');
        if (!out.endsWith('\n')) out += '\n';
      }
      writeKeepingMode(path, out);
      return { backup };
    },
  };
}

// ---------------------------------------------------------------------------
// Claude Code: through its own CLI (`claude mcp …`), user scope.

export function planClaudeCode(ctx: SetupCtx): Plan | null {
  const bin = ctx.which('claude');
  if (!bin) return null;
  const name = 'Claude Code';
  const where = 'claude mcp (user scope)';
  const got = ctx.run('claude', ['mcp', 'get', 'memgate']);
  const exists = got.status === 0;
  const out = got.stdout + got.stderr;
  const ours = ctx.oauth ? out.includes(ctx.mcpUrl) && !/authorization/i.test(out) : /memgate-cli/.test(out) && (!ctx.customUrl || out.includes(ctx.mcpUrl));
  const state: PlanState = !exists ? 'add' : ours ? 'configured' : 'replace';
  const addArgs = ctx.oauth
    ? ['mcp', 'add', '--transport', 'http', '--scope', 'user', 'memgate', ctx.mcpUrl]
    : [
        'mcp',
        'add',
        // -e is variadic in Claude Code: it must be followed by another option, never by the name.
        ...(ctx.customUrl ? ['-e', `MEMGATE_URL=${ctx.mcpUrl}`] : []),
        '--scope',
        'user',
        'memgate',
        '--',
        ...(ctx.platform === 'win32' ? ['cmd', '/c', 'npx'] : ['npx']),
        '-y',
        'memgate-cli',
      ];
  return {
    id: 'claude-code',
    name,
    where,
    state,
    apply: () => {
      if (state === 'configured') return {};
      if (state === 'replace') {
        // The old entry may live in another scope; try user first, then local.
        const rm = ctx.run('claude', ['mcp', 'remove', 'memgate', '--scope', 'user']);
        if (rm.status !== 0) ctx.run('claude', ['mcp', 'remove', 'memgate']);
      }
      const r = ctx.run('claude', addArgs);
      if (r.status !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n')[0] || `claude exited ${r.status}`);
      return {};
    },
  };
}

// ---------------------------------------------------------------------------

export function claudeDesktopConfig(ctx: Pick<SetupCtx, 'home' | 'platform' | 'env'>): string {
  if (ctx.platform === 'darwin') return join(ctx.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (ctx.platform === 'win32') return join(ctx.env.APPDATA || join(ctx.home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
  return join(ctx.env.XDG_CONFIG_HOME || join(ctx.home, '.config'), 'Claude', 'claude_desktop_config.json');
}

/** Every supported client found on this computer, in a fixed order. */
export function detectClients(ctx: SetupCtx): Plan[] {
  const plans: Plan[] = [];
  const has = (p: string) => existsSync(p);
  const remoteJson = (extra: Record<string, unknown> = {}) => ({ url: ctx.mcpUrl, ...extra });

  const cc = planClaudeCode(ctx);
  if (cc) plans.push(cc);

  const cursorDir = join(ctx.home, '.cursor');
  if (has(cursorDir) || ctx.which('cursor')) {
    plans.push(planJsonClient(ctx, 'cursor', 'Cursor', join(cursorDir, 'mcp.json'), ctx.oauth ? remoteJson() : stdioEntry(ctx)));
  }

  const codexDir = ctx.env.CODEX_HOME || join(ctx.home, '.codex');
  if (has(codexDir) || ctx.which('codex')) plans.push(planCodex(ctx));

  const desktop = claudeDesktopConfig(ctx);
  if (has(dirname(desktop))) plans.push(planJsonClient(ctx, 'claude-desktop', 'Claude Desktop', desktop, stdioEntry(ctx)));

  const windsurfDir = join(ctx.home, '.codeium', 'windsurf');
  if (has(windsurfDir)) plans.push(planJsonClient(ctx, 'windsurf', 'Windsurf', join(windsurfDir, 'mcp_config.json'), stdioEntry(ctx)));

  const geminiDir = join(ctx.home, '.gemini');
  if (has(geminiDir) || ctx.which('gemini')) plans.push(planJsonClient(ctx, 'gemini', 'Gemini CLI', join(geminiDir, 'settings.json'), stdioEntry(ctx)));

  return plans;
}

/** Clients that need a restart to pick up a new MCP server. */
export const NEEDS_RESTART: ClientId[] = ['cursor', 'claude-desktop', 'windsurf', 'codex', 'gemini'];
