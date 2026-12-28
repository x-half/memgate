import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import { VERSION, type CliConfig } from './config.js';

const log = (...a: unknown[]) => console.error('[memgate-cli]', ...a);

export interface ClientIdentity {
  name: string;
  version: string;
}

/** Connects to the remote MemGate endpoint, identifying as the local client that started us. */
export async function connectRemote(config: CliConfig, identity: ClientIdentity): Promise<Client> {
  const client = new Client({ name: identity.name, version: identity.version }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: { headers: { Authorization: `Bearer ${config.token}`, 'User-Agent': `memgate-cli/${VERSION}` } },
  });
  await client.connect(transport);
  return client;
}

function describe(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/401|unauthorized|invalid_token/i.test(msg)) return 'MemGate rejected the token (revoked or invalid). Create a new token in the MemGate console.';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(msg)) return `Cannot reach MemGate (${msg}). Check your network and MEMGATE_URL.`;
  return msg;
}

/**
 * Local stdio MCP server whose tools are the remote MemGate tools. The remote connection is
 * opened lazily on first use so the local client's clientInfo (e.g. "Claude Desktop") can be
 * forwarded and recorded as the memory's source.
 */
export function createBridge(config: CliConfig) {
  const server = new Server({ name: 'memgate-cli', version: VERSION }, {
      capabilities: { tools: {} },
      instructions:
        "MemGate is the user's long-term memory shared by all of their AI tools. Call memory_brief once at the start of a session, " +
        'memory_search before answering anything that may depend on the user\'s preferences, history or projects, memory_upsert to save durable facts ' +
        '(never secrets), and memory_archive for outdated ones.',
    });
  let remote: Promise<Client> | null = null;

  const getRemote = () => {
    if (!remote) {
      const local = server.getClientVersion();
      const identity = { name: local?.name || 'memgate-cli', version: local?.version ? `${local.version} via memgate-cli/${VERSION}` : VERSION };
      remote = connectRemote(config, identity).catch((e) => {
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
      if (first instanceof McpError && first.code !== ErrorCode.ConnectionClosed && first.code !== ErrorCode.RequestTimeout) throw first;
      log('retrying after error:', describe(first));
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
      throw new McpError(ErrorCode.InternalError, describe(e));
    }
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      return await withRemote((c) => c.callTool({ name: req.params.name, arguments: req.params.arguments ?? {} }));
    } catch (e) {
      if (e instanceof McpError && e.code === ErrorCode.InvalidParams) throw e;
      return { content: [{ type: 'text' as const, text: `MemGate error: ${describe(e)}` }], isError: true };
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
