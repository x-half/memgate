import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { NotSignedInError, resolveAuth, type ResolvedAuth } from './auth.js';
import { VERSION, type CliConfig } from './config.js';
import { detectLang, M } from './i18n.js';

const log = (...a: unknown[]) => console.error('[memgate-cli]', ...a);

export interface ClientIdentity {
  name: string;
  version: string;
}

/** Connects to the remote MemGate endpoint, identifying as the local client that started us. */
export async function connectRemote(auth: Pick<ResolvedAuth, 'url' | 'token'>, identity: ClientIdentity): Promise<Client> {
  const client = new Client({ name: identity.name, version: identity.version }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(auth.url), {
    requestInit: { headers: { Authorization: `Bearer ${auth.token}`, 'User-Agent': `memgate-cli/${VERSION}` } },
  });
  await client.connect(transport);
  return client;
}

export function describe(e: unknown, source: ResolvedAuth['source'] | null = null): string {
  const t = M[detectLang()];
  if (e instanceof NotSignedInError) return t.notLoggedInMcp;
  const msg = e instanceof Error ? e.message : String(e);
  if (/401|unauthorized|invalid_token/i.test(msg)) {
    return source === 'stored' ? t.revokedMcp : 'MemGate rejected the token (revoked or invalid). Create a new token in the MemGate console, or remove MEMGATE_TOKEN and run `npx memgate-cli login`.';
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(msg)) return `Cannot reach MemGate (${msg}). Check your network and MEMGATE_URL.`;
  return msg;
}

/**
 * Whether a failed call is worth one reconnect + retry: network failures, a closed connection or
 * timeout, and HTTP 404 (session expired). Never HTTP 4xx answers such as 429 rate limits, 400 or
 * 401: repeating those only repeats the refusal (and a 429 would count against the limit again).
 */
export function shouldRetry(e: unknown): boolean {
  if (e instanceof StreamableHTTPError) return e.code === 404;
  if (e instanceof McpError) return e.code === ErrorCode.ConnectionClosed || e.code === ErrorCode.RequestTimeout;
  const msg = e instanceof Error ? `${e.name} ${e.message} ${String((e as { cause?: unknown }).cause ?? '')}` : String(e);
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|socket hang up|network|terminated/i.test(msg) && !/\b(4\d\d)\b/.test(msg);
}

/**
 * Local stdio MCP server whose tools are the remote MemGate tools. The remote connection is
 * opened lazily on first use so the local client's clientInfo (e.g. "Claude Desktop") can be
 * forwarded and recorded as the memory's source.
 */
export function createBridge(config: CliConfig, resolve: () => ResolvedAuth | null = () => resolveAuth(config)) {
  const server = new Server({ name: 'memgate-cli', version: VERSION }, {
      capabilities: { tools: {} },
      instructions:
        "MemGate is the user's long-term memory shared by all of their AI tools. Call memory_brief once at the start of a session, " +
        "memory_search before answering anything that may depend on the user's preferences, history or projects, memory_upsert to save durable facts " +
        '(search first so the same topic + title is updated, never secrets), and memory_archive with a reason for outdated ones. ' +
        'Always pass agent: "<your product name>" (e.g. "Claude Desktop") to memory_upsert and memory_archive. Tell the user briefly when you save something.',
    });
  let remote: Promise<Client> | null = null;
  let source: ResolvedAuth['source'] | null = null;

  const getRemote = () => {
    if (!remote) {
      // Re-read on every (re)connect: a `memgate-cli login` run after this AI app started is picked up.
      const auth = resolve();
      if (!auth) return Promise.reject(new NotSignedInError());
      source = auth.source;
      const local = server.getClientVersion();
      const identity = { name: local?.name || 'memgate-cli', version: local?.version ? `${local.version} via memgate-cli/${VERSION}` : VERSION };
      remote = connectRemote(auth, identity).catch((e) => {
        remote = null;
        throw e;
      });
    }
    return remote;
  };

  /** Run against the remote; on failure reconnect once (e.g. an expired session). */
  async function withRemote<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    try {
      return await fn(await getRemote());
    } catch (first) {
      if (!shouldRetry(first)) throw first;
      log('retrying after error:', describe(first, source));
      const stale = remote;
      remote = null;
      await stale?.then((c) => c.close()).catch(() => {});
      return fn(await getRemote());
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    try {
      return await withRemote((c) => c.listTools());
    } catch (e) {
      throw new McpError(ErrorCode.InternalError, describe(e, source));
    }
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      return await withRemote((c) => c.callTool({ name: req.params.name, arguments: req.params.arguments ?? {} }));
    } catch (e) {
      if (e instanceof McpError && e.code === ErrorCode.InvalidParams) throw e;
      return { content: [{ type: 'text' as const, text: `MemGate error: ${describe(e, source)}` }], isError: true };
    }
  });

  return {
    server,
    async start(transport: Transport) {
      await server.connect(transport);
    },
    async close() {
      await remote?.then((c) => c.close()).catch(() => {});
      await server.close();
    },
  };
}
