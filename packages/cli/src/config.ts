export const VERSION = '0.1.0';
export const DEFAULT_URL = 'https://memgate.half-snow-3.workers.dev/mcp';

export interface CliConfig {
  url: string;
  token: string;
  check: boolean;
  tokenFromArgv: boolean;
}

export type ParseResult = { kind: 'run'; config: CliConfig } | { kind: 'help' } | { kind: 'version' } | { kind: 'error'; message: string };

export const HELP = `memgate-cli ${VERSION}
Local stdio MCP server that bridges desktop AI agents to your MemGate memory.

Usage:
  npx -y memgate-cli [--token mg_sk_...] [--url https://.../mcp] [--check]

Options:
  --token <token>  MemGate agent token (or env MEMGATE_TOKEN; the env var is preferred
                   because command-line arguments are visible to other local processes)
  --url <url>      MemGate MCP endpoint (or env MEMGATE_URL), default ${DEFAULT_URL}
  --check          Connect once, print the memory brief to stderr and exit
  -h, --help       Show this help
  -v, --version    Show the version

Example MCP client config:
  {
    "mcpServers": {
      "memgate": {
        "command": "npx",
        "args": ["-y", "memgate-cli"],
        "env": { "MEMGATE_TOKEN": "mg_sk_..." }
      }
    }
  }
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

export function parseArgs(argv: string[], env: Record<string, string | undefined>): ParseResult {
  let token: string | undefined;
  let url: string | undefined;
  let check = false;
  let tokenFromArgv = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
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
          url = value();
          break;
        case '--check':
          check = true;
          break;
        default:
          return { kind: 'error', message: `Unknown option: ${a}\n\n${HELP}` };
      }
    } catch (e) {
      return { kind: 'error', message: (e as Error).message };
    }
  }
  token ??= env.MEMGATE_TOKEN;
  url ??= env.MEMGATE_URL ?? DEFAULT_URL;
  if (!token) return { kind: 'error', message: 'Missing token: pass --token or set MEMGATE_TOKEN (create one at your MemGate console → Tokens).' };
  token = token.trim();
  if (!/^mg_sk_[0-9A-Za-z]{20,}$/.test(token)) return { kind: 'error', message: 'Invalid token: MemGate agent tokens start with mg_sk_.' };
  try {
    url = normalizeUrl(url);
  } catch (e) {
    return { kind: 'error', message: `Invalid URL: ${(e as Error).message}` };
  }
  return { kind: 'run', config: { url, token, check, tokenFromArgv } };
}
