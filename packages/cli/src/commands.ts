/** login / logout / whoami / setup. User-facing output goes to stdout (the bridge alone keeps stdout for MCP). */
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { resolveAuth } from './auth.js';
import { VERSION, type CommandOptions } from './config.js';
import { credentialsPath, findCredential, readCredentials, removeCredential, saveCredential, type StoredCredential } from './credentials.js';
import { detectLang, M, type Messages } from './i18n.js';
import { isHeadless, isLikelyEphemeral, LoginError, loginDevice, loginLoopback, openBrowser, type LoginIO, type TokenResponse } from './login.js';
import { defaultCtx, detectClients, NEEDS_RESTART, type Plan, type SetupCtx } from './setup.js';
import { DEFAULT_URL } from './config.js';

export interface Runtime {
  out: (line: string) => void;
  lang: Messages;
  credPath: string;
  io: LoginIO;
  isTTY: boolean;
  ask: (question: string) => Promise<boolean>;
  setupCtx?: (opts: CommandOptions) => SetupCtx;
  fetch: typeof fetch;
}

export function defaultRuntime(): Runtime {
  const out = (l: string) => process.stdout.write(l + '\n');
  return {
    out,
    lang: M[detectLang()],
    credPath: credentialsPath(),
    io: { print: out, open: (u) => openBrowser(u) },
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask: async (q) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return /^y(es)?$/i.test((await rl.question(q)).trim());
      } finally {
        rl.close();
      }
    },
    fetch,
  };
}

const tilde = (p: string) => {
  const h = homedir();
  return h && p.startsWith(h) ? '~' + p.slice(h.length) : p;
};
const origin = (u: string) => new URL(u).origin;
const who = (login: string | null | undefined) => (login ? `@${login}` : 'MemGate');

export class CommandError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
  }
}

async function callBearer(rt: Runtime, url: string, token: string, method: 'GET' | 'POST') {
  try {
    const r = await rt.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, 'User-Agent': `memgate-cli/${VERSION}` } });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  } catch (e) {
    throw new CommandError(`cannot reach ${new URL(url).host} (${(e as Error).message})`);
  }
}

export async function login(opts: CommandOptions, rt: Runtime): Promise<StoredCredential> {
  const t = rt.lang;
  const server = origin(opts.url);
  rt.out(t.loginTo(new URL(server).host));
  rt.out('');
  const previous = findCredential(readCredentials(rt.credPath), server);
  const headless = isHeadless();
  const io = { ...rt.io, fetch: rt.fetch };
  let tok: TokenResponse;
  try {
    if (opts.device || headless) {
      tok = await loginDevice({ server, tryOpen: !headless && !opts.noBrowser, messages: t }, io);
    } else {
      try {
        tok = await loginLoopback({ server, noBrowser: opts.noBrowser, messages: t }, io);
      } catch (e) {
        // No loopback listener possible (sandboxes, locked-down hosts): fall back to the device flow.
        if (e instanceof LoginError && e.code === 'network' && /listen/.test(e.message)) tok = await loginDevice({ server, tryOpen: true, messages: t }, io);
        else throw e;
      }
    }
  } catch (e) {
    if (e instanceof LoginError) {
      throw new CommandError(e.code === 'denied' ? t.denied : e.code === 'timeout' ? t.timeout : e.code === 'expired' ? t.expired : t.failed(e.message));
    }
    throw e;
  }
  const sameOrigin = (() => {
    try {
      return origin(tok.mcp_url) === server;
    } catch {
      return false;
    }
  })();
  const cred: StoredCredential = {
    server,
    mcp_url: opts.urlExplicit ? opts.url : sameOrigin ? tok.mcp_url : `${server}/mcp`,
    token: tok.access_token,
    token_id: tok.token_id,
    token_name: tok.token_name,
    account: tok.account,
    created_at: new Date().toISOString(),
  };
  saveCredential(cred, rt.credPath);
  rt.out('');
  rt.out(t.loggedIn(who(tok.account?.login), tok.token_name, tilde(rt.credPath)));
  if (isLikelyEphemeral()) {
    rt.out('');
    rt.out(t.sandboxWarn(cred.mcp_url));
  }
  // The token this computer used before is replaced: revoke it so tokens do not pile up.
  if (previous && previous.token !== cred.token) {
    await callBearer(rt, `${server}/cli/revoke`, previous.token, 'POST').catch(() => undefined);
  }
  return cred;
}

export interface WhoamiResult {
  account: { login: string | null; name: string | null };
  token: { id: string; name: string; prefix: string };
  stats: { active: number; archived: number; topics: number };
}

/** null = the stored token was refused (revoked). */
async function fetchWhoami(rt: Runtime, server: string, token: string): Promise<WhoamiResult | null> {
  const r = await callBearer(rt, `${server}/cli/whoami`, token, 'GET');
  if (r.status === 401) return null;
  if (r.status !== 200) throw new CommandError(`HTTP ${r.status} ${String(r.json.error ?? '')}`);
  return r.json as unknown as WhoamiResult;
}

export async function whoami(opts: CommandOptions, rt: Runtime): Promise<WhoamiResult> {
  const t = rt.lang;
  const auth = resolveAuth({ url: opts.url, urlExplicit: opts.urlExplicit, token: process.env.MEMGATE_TOKEN || undefined }, rt.credPath);
  if (!auth) throw new CommandError(t.notLoggedIn);
  const server = origin(auth.url);
  const w = await fetchWhoami(rt, server, auth.token);
  if (!w) throw new CommandError(t.revokedLocal);
  rt.out(t.whoami(who(w.account.login), new URL(server).host));
  rt.out(t.tokenLine(w.token.name, w.token.prefix));
  rt.out(t.statsLine(w.stats.active, w.stats.topics));
  if (auth.source === 'stored') rt.out(t.credsAt(tilde(rt.credPath)));
  return w;
}

export async function logout(opts: CommandOptions, rt: Runtime): Promise<void> {
  const t = rt.lang;
  const file = readCredentials(rt.credPath);
  const entry = findCredential(file, opts.urlExplicit ? origin(opts.url) : undefined);
  if (!entry) {
    rt.out(t.nothingToLogout);
    return;
  }
  let problem: string | null = null;
  try {
    const r = await callBearer(rt, `${entry.server}/cli/revoke`, entry.token, 'POST');
    // 401 = already revoked: nothing left to do on the server.
    if (r.status !== 200 && r.status !== 401) problem = `HTTP ${r.status}`;
  } catch (e) {
    problem = (e as Error).message;
  }
  removeCredential(entry.server, rt.credPath);
  rt.out(problem ? t.loggedOutLocalOnly(problem) : t.loggedOut(entry.token_name));
}

const reasonText = (t: Messages, p: Plan) => (p.reason === 'inline_toml' ? t.inlineToml : p.reason === 'invalid_json' ? t.invalidJson : t.cmdFailed(''));

export async function setup(opts: CommandOptions, rt: Runtime): Promise<{ applied: Plan[]; plans: Plan[] }> {
  const t = rt.lang;
  const server = origin(opts.url);
  rt.out(t.setupTitle);
  rt.out('');

  // 1. Signed in? (a stored token that the server still accepts)
  const stored = findCredential(readCredentials(rt.credPath), opts.urlExplicit ? server : undefined);
  let cred: StoredCredential | null = stored && (!opts.urlExplicit || stored.server === server) ? stored : null;
  let info: WhoamiResult | null = cred ? await fetchWhoami(rt, cred.server, cred.token) : null;
  if (!info) {
    rt.out(t.setupNeedLogin);
    cred = await login({ ...opts, url: cred && !opts.urlExplicit ? cred.mcp_url : opts.url }, rt);
    info = await fetchWhoami(rt, cred.server, cred.token);
    if (!info) throw new CommandError(t.revokedLocal);
  } else {
    rt.out(t.setupSignedIn(who(info.account.login)));
  }
  rt.out('');

  // 2. Detect and configure clients.
  const mcpUrl = cred!.mcp_url;
  const ctx = (rt.setupCtx ?? ((o) => defaultCtx(mcpUrl, mcpUrl !== DEFAULT_URL, o.oauth)))(opts);
  const plans = detectClients(ctx);
  if (!plans.length) rt.out(t.noneFound);
  else rt.out(t.detecting);
  const applied: Plan[] = [];
  const canAsk = rt.isTTY && !opts.yes;
  let dryRun = false;
  for (const p of plans) {
    const where = tilde(p.where);
    if (p.state === 'configured') {
      rt.out(`  ✓ ${p.name} · ${t.configured}  (${where})`);
      continue;
    }
    if (p.state === 'invalid') {
      rt.out(`  – ${p.name} · ${t.cannotEdit(reasonText(t, p))}  (${where})`);
      continue;
    }
    rt.out(`  • ${p.name} · ${p.state === 'add' ? t.willAdd : t.willReplace}  (${where})`);
    let go = opts.yes;
    if (!go && canAsk) go = await rt.ask(`    ${t.ask(p.name)}`);
    if (!go) {
      if (!canAsk && !opts.yes) dryRun = true;
      else rt.out(`    ${t.skipped}`);
      continue;
    }
    try {
      const r = p.apply();
      applied.push(p);
      rt.out(`    ${t.done}${r.backup ? ` · ${t.backup(tilde(r.backup))}` : ''}`);
    } catch (e) {
      rt.out(`    ${t.cannotEdit(t.cmdFailed((e as Error).message))}`);
    }
  }
  if (dryRun) {
    rt.out('');
    rt.out(t.nonTtySkip);
  }

  // 3. What is left for the user, and a live check.
  rt.out('');
  const restart = applied.filter((p) => NEEDS_RESTART.includes(p.id)).map((p) => p.name);
  if (restart.length) rt.out(t.restart(restart.join(rt.lang === M.zh ? '、' : ', ')));
  if (applied.some((p) => p.id === 'claude-code')) rt.out(t.claudeCodeNext);
  rt.out(t.verify(info.stats.active, info.stats.topics));
  rt.out(t.chatHint(mcpUrl));
  return { applied, plans };
}
