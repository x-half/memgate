export const VERSION = '0.2.0';
export const DEFAULT_URL = 'https://mem.halfxai.com/mcp';

export interface CliConfig {
  url: string;
  /** From --token or MEMGATE_TOKEN; otherwise the stored sign-in is used. */
  token?: string;
  check: boolean;
  tokenFromArgv: boolean;
  /** --url or MEMGATE_URL was given (otherwise the stored default server may be used). */
  urlExplicit: boolean;
}

export type Command = 'login' | 'logout' | 'whoami' | 'setup';

export interface CommandOptions {
  url: string;
  urlExplicit: boolean;
  device: boolean;
  noBrowser: boolean;
  yes: boolean;
  oauth: boolean;
}

export type ParseResult =
  | { kind: 'run'; config: CliConfig }
  | { kind: 'command'; command: Command; options: CommandOptions }
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'error'; message: string };

export const HELP = `memgate-cli ${VERSION}
Connect the AI tools on your computer to your MemGate memory.

Usage:
  npx -y memgate-cli setup [--yes]   Sign in (opens the browser) and add MemGate to every AI tool
                                     found: Claude Code, Cursor, Codex, Claude Desktop, Windsurf,
                                     Gemini CLI. Asks per tool; --yes accepts all.
  npx memgate-cli login              Sign in: opens the browser, you click Authorize.
  npx memgate-cli login --device     Sign in from SSH / a machine without a browser: shows a
                                     code to enter at <server>/device on any device.
  npx memgate-cli whoami             Show the signed-in account (alias: status).
  npx memgate-cli logout             Revoke this computer's token and delete it locally.
  npx -y memgate-cli                 Run the stdio MCP bridge (what AI tools start).

Options:
  --url <url>      MemGate server (or env MEMGATE_URL), default ${DEFAULT_URL}
  --device         login/setup: use the device-code flow (automatic over SSH or without a display)
  --no-browser     login/setup: print the sign-in link instead of opening the browser
  -y, --yes        setup: change every detected tool without asking
  --oauth          setup: give Claude Code, Cursor and Codex the remote URL and let them sign in
                   with MemGate's OAuth themselves, instead of the local bridge
  --token <token>  bridge: use this token instead of the stored sign-in (env MEMGATE_TOKEN is
                   preferred; command-line arguments are visible to other local processes)
  --check          bridge: connect once, print the memory brief and exit
  -h, --help       Show this help
  -v, --version    Show the version

Credentials are stored in ~/.config/memgate/credentials.json (mode 0600; %APPDATA%\\memgate on
Windows). No AI tool's config file ever contains the token.
`;

/** Accepts the site origin or the full /mcp URL. */
export function normalizeUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) {
    throw new Error('MemGate URL must use https (http is only allowed for localhost)');
  }
  if (u.pathname === '/' || u.pathname === '') u.pathname = '/mcp';
  u.hash = '';
  return u.toString();
}

const COMMANDS: Record<string, Command> = { login: 'login', logout: 'logout', whoami: 'whoami', status: 'whoami', setup: 'setup' };

export function parseArgs(argv: string[], env: Record<string, string | undefined>): ParseResult {
  let token: string | undefined;
  let url: string | undefined;
  let check = false;
  let tokenFromArgv = false;
  let command: Command | undefined;
  const opts = { device: false, noBrowser: false, yes: false, oauth: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (i === 0 && !a.startsWith('-')) {
      if (a === 'help') return { kind: 'help' };
      if (a === 'version') return { kind: 'version' };
      command = COMMANDS[a];
      if (!command) return { kind: 'error', message: `Unknown command: ${a}\n\n${HELP}` };
      continue;
    }
    const [flag, inline] = a.includes('=') && a.startsWith('--') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const v = argv[++i];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      return v;
    };
    try {
      switch (flag) {
        case '-h':
        case '--help':
          return { kind: 'help' };
        case '-v':
        case '--version':
          return { kind: 'version' };
        case '--token':
          token = value();
          tokenFromArgv = true;
          break;
        case '--url':
        case '--server':
          url = value();
          break;
        case '--check':
          check = true;
          break;
        case '--device':
          opts.device = true;
          break;
        case '--no-browser':
          opts.noBrowser = true;
          break;
        case '-y':
        case '--yes':
          opts.yes = true;
          break;
        case '--oauth':
          opts.oauth = true;
          break;
        default:
          return { kind: 'error', message: `Unknown option: ${a}\n\n${HELP}` };
      }
    } catch (e) {
      return { kind: 'error', message: (e as Error).message };
    }
  }
  const urlExplicit = url !== undefined || Boolean(env.MEMGATE_URL);
  url ??= env.MEMGATE_URL ?? DEFAULT_URL;
  try {
    url = normalizeUrl(url);
  } catch (e) {
    return { kind: 'error', message: `Invalid URL: ${(e as Error).message}` };
  }
  if (command) return { kind: 'command', command, options: { url, urlExplicit, ...opts } };

  token ??= env.MEMGATE_TOKEN || undefined;
  if (token !== undefined) {
    token = token.trim();
    if (!/^mg_sk_[0-9A-Za-z]{20,}$/.test(token)) return { kind: 'error', message: 'Invalid token: MemGate agent tokens start with mg_sk_.' };
  }
  return { kind: 'run', config: { url, token, check, tokenFromArgv, urlExplicit } };
}
