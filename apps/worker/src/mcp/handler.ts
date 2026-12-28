/**
 * MCP over Streamable HTTP (JSON responses, no SSE), dual-era:
 *  - legacy (2024-11-05 … 2025-11-25): initialize handshake, Mcp-Session-Id, optional batches;
 *  - modern (2026-07-28): stateless requests carrying protocol version + clientInfo in _meta,
 *    server/discover, header/body validation.
 */
import type { AuthProps, Env } from '../env';
import { LIMITS } from '../lib/limits';
import { dailyWriteQuota, minuteLimit, minuteLimitOf } from '../lib/ratelimit';
import { McpSessionRepo, MemoryRepo, oauthRowLive, TokenRepo, type TokenRow } from '../repo';
import { cleanClientName, missingIdentityMessage, parseAgent, realClientName, resolveIdentity } from './identity';
import { callTool, isToolName, serverInstructions, TOOLS, WRITE_TOOLS } from './tools';

export { cleanClientName };

export const SERVER_INFO = { name: 'memgate', title: 'MemGate', version: '0.1.0' } as const;
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const MODERN_VERSIONS = ['2026-07-28'] as const;
export const ALL_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CLIENT = 'io.modelcontextprotocol/clientInfo';
const META_SERVER = 'io.modelcontextprotocol/serverInfo';

export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  rateLimited: -32029,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const;

type Id = string | number | null;
interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}

interface Outcome {
  /** JSON-RPC response object, or null for notifications. */
  body: Record<string, unknown> | null;
  status?: number;
  headers?: Record<string, string>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });

const rpcError = (id: Id, code: number, message: string, data?: unknown) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});
const rpcResult = (id: Id, result: unknown) => ({ jsonrpc: '2.0', id, result });


function decodeHeaderValue(v: string | null): string | null {
  if (v === null) return null;
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v);
  if (!m) return v;
  try {
    const bin = atob(m[1]!);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/**
 * DNS-rebinding guard from the MCP transport spec. /mcp only accepts credentials in the
 * Authorization header (nothing ambient such as cookies), so a hostile page cannot act as the
 * user here; any https origin is therefore allowed for browser-based MCP clients (hosted
 * inspectors), while http origins other than loopback are refused.
 */
function originAllowed(origin: string | null, env: Env): boolean {
  if (origin === null) return true; // server-to-server clients send no Origin
  try {
    const u = new URL(origin);
    if (u.origin === new URL(env.PUBLIC_URL).origin) return true;
    if (u.protocol === 'https:') return true; // browser-based MCP clients (e.g. hosted inspectors)
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  } catch {
    return false;
  }
}

export interface McpContext {
  env: Env;
  ctx: ExecutionContext;
  auth: AuthProps;
  token: TokenRow;
}

/** Entry point for every request to /mcp that already passed authentication. */
export async function handleMcpRequest(request: Request, env: Env, ctx: ExecutionContext, auth: AuthProps): Promise<Response> {
  if (!originAllowed(request.headers.get('Origin'), env)) {
    return json({ jsonrpc: '2.0', error: { code: ERR.invalidRequest, message: 'Origin not allowed' } }, 403);
  }

  // The credential must still be live in D1: covers revoked mg_sk_ tokens and revoked OAuth rows.
  const tokens = new TokenRepo(env.DB, auth.userId);
  const token = await tokens.get(auth.tokenId);
  if (!oauthRowLive(token, auth)) {
    return json({ jsonrpc: '2.0', error: { code: ERR.invalidRequest, message: 'This credential has been revoked.' } }, 401, {
      'WWW-Authenticate': `Bearer error="invalid_token", error_description="revoked", resource_metadata="${env.PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`,
    });
  }
  const mc: McpContext = { env, ctx, auth, token };

  if (request.method === 'GET') {
    return new Response('This MCP endpoint does not offer an SSE stream; send JSON-RPC messages with POST.', {
      status: 405,
      headers: { Allow: 'POST, DELETE', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  if (request.method === 'DELETE') {
    const sid = request.headers.get('Mcp-Session-Id');
    if (!sid) return new Response(null, { status: 400 });
    const deleted = await new McpSessionRepo(env.DB).delete(sid, auth.tokenId, auth.userId);
    return new Response(null, { status: deleted ? 204 : 404 });
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST, DELETE' } });
  }

  const ctype = request.headers.get('Content-Type') ?? '';
  if (!/^application\/json\b/i.test(ctype)) {
    return json(rpcError(null, ERR.invalidRequest, 'Content-Type must be application/json'), 415);
  }
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > LIMITS.maxBodyBytes) return json(rpcError(null, ERR.invalidRequest, `Request body exceeds ${LIMITS.maxBodyBytes} bytes`), 413);
  const raw = await readLimited(request, LIMITS.maxBodyBytes);
  if (raw === null) return json(rpcError(null, ERR.invalidRequest, `Request body exceeds ${LIMITS.maxBodyBytes} bytes`), 413);

  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return json(rpcError(null, ERR.parse, 'Parse error: body is not valid JSON'), 400);
  }

  if (Array.isArray(msg)) return handleBatch(msg, request, mc);

  const out = await handleMessage(msg, request, mc, false);
  if (!out.body) return new Response(null, { status: out.status ?? 202, headers: out.headers });
  return json(out.body, out.status ?? 200, out.headers);
}

async function readLimited(request: Request, max: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/** JSON-RPC batches (legacy 2025-03-26 clients). initialize may not be batched; modern requests may not be batched. */
async function handleBatch(batch: unknown[], request: Request, mc: McpContext): Promise<Response> {
  if (batch.length === 0) return json(rpcError(null, ERR.invalidRequest, 'Invalid Request: empty batch'), 400);
  if (batch.length > 20) return json(rpcError(null, ERR.invalidRequest, 'Invalid Request: batches are limited to 20 messages'), 400);
  const responses: Record<string, unknown>[] = [];
  for (const item of batch) {
    const out = await handleMessage(item, request, mc, true);
    if (out.body) responses.push(out.body);
  }
  if (!responses.length) return new Response(null, { status: 202 });
  return json(responses);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

async function handleMessage(msg: unknown, request: Request, mc: McpContext, inBatch: boolean): Promise<Outcome> {
  if (!isRecord(msg) || msg.jsonrpc !== '2.0') {
    return { body: rpcError(isRecord(msg) ? (validId(msg.id) ?? null) : null, ERR.invalidRequest, 'Invalid Request: expected a JSON-RPC 2.0 object'), status: 400 };
  }
  // Client-sent responses (e.g. to server requests we never make) are accepted and ignored.
  if (!('method' in msg) && ('result' in msg || 'error' in msg)) return { body: null, status: 202 };
  if (typeof msg.method !== 'string' || !msg.method) {
    return { body: rpcError(validId(msg.id) ?? null, ERR.invalidRequest, 'Invalid Request: method must be a string'), status: 400 };
  }
  if (msg.params !== undefined && !isRecord(msg.params)) {
    return { body: rpcError(validId(msg.id) ?? null, ERR.invalidParams, 'Invalid params: params must be an object'), status: 400 };
  }
  const isNotification = !('id' in msg);
  if (!isNotification && (msg.id === null || validId(msg.id) === undefined)) {
    return { body: rpcError(null, ERR.invalidRequest, 'Invalid Request: id must be a string or number'), status: 400 };
  }
  const req = msg as unknown as JsonRpcRequest;

  if (isNotification) {
    // notifications/initialized, notifications/cancelled, … — nothing to do on a stateless JSON server.
    return { body: null, status: 202 };
  }

  const meta = isRecord(req.params?._meta) ? (req.params!._meta as Record<string, unknown>) : null;
  const modernVersion = meta && typeof meta[META_VERSION] === 'string' ? (meta[META_VERSION] as string) : null;

  if (modernVersion !== null && req.method !== 'initialize') {
    if (inBatch) return { body: rpcError(req.id!, ERR.invalidRequest, 'Batching is not supported for this protocol version') };
    return handleModern(req, modernVersion, meta!, request, mc);
  }
  if (inBatch && req.method === 'initialize') {
    return { body: rpcError(req.id!, ERR.invalidRequest, 'Invalid Request: initialize must not be part of a JSON-RPC batch') };
  }
  return handleLegacy(req, request, mc);
}

function validId(id: unknown): Id | undefined {
  if (typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id))) return id;
  if (id === null) return null;
  return undefined;
}

// ---------------------------------------------------------------------------
// Legacy era

async function handleLegacy(req: JsonRpcRequest, request: Request, mc: McpContext): Promise<Outcome> {
  const id = req.id!;
  const { env, auth } = mc;

  if (req.method === 'initialize') {
    const params = req.params ?? {};
    const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : null;
    if (!requested) return { body: rpcError(id, ERR.invalidParams, 'Invalid params: protocolVersion is required') };
    const negotiated = (LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : LEGACY_VERSIONS[0];
    const clientInfo = isRecord(params.clientInfo) ? params.clientInfo : {};
    // Only a real name is kept: an empty name marks a session that cannot attribute writes.
    const clientName = realClientName(clientInfo.name);
    const clientVersion = cleanClientName(clientInfo.version);
    const rl = await minuteLimit(env, 'init', auth.tokenId);
    if (!rl.ok) {
      return {
        body: rpcError(id, ERR.rateLimited, `Rate limit exceeded: at most ${minuteLimitOf('init')} initialize requests per minute per token. Retry in ${rl.retryAfter}s.`, { retryAfter: rl.retryAfter }),
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfter) },
      };
    }
    const sessionId = await new McpSessionRepo(env.DB).create({
      tokenId: auth.tokenId,
      userId: auth.userId,
      clientName: clientName ?? '',
      clientVersion,
      protocolVersion: negotiated,
    });
    touchToken(mc, clientName);
    return {
      body: rpcResult(id, {
        protocolVersion: negotiated,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: serverInstructions(env.PUBLIC_URL),
      }),
      headers: { 'Mcp-Session-Id': sessionId },
    };
  }

  const headerVersion = request.headers.get('MCP-Protocol-Version');
  if (headerVersion && !(ALL_VERSIONS as string[]).includes(headerVersion)) {
    return { body: rpcError(id, ERR.invalidRequest, `Unsupported MCP-Protocol-Version: ${headerVersion}`, { supported: ALL_VERSIONS }), status: 400 };
  }

  // An unknown or expired Mcp-Session-Id is deliberately served (not 404): sessions only carry
  // the client's name, and failing the call would make clients re-initialize for nothing.
  let sessionClient: string | null = null;
  const sid = request.headers.get('Mcp-Session-Id');
  if (sid) {
    const sessions = new McpSessionRepo(env.DB);
    const s = await sessions.get(sid, auth.tokenId, auth.userId);
    if (s) {
      sessionClient = realClientName(s.client_name);
      mc.ctx.waitUntil(sessions.touch(s.id, s.last_seen_at).catch((e) => console.error('session touch failed', e)));
    }
  }
  return dispatch(req, { sessionClient }, mc, 'legacy');
}

interface CallerInfo {
  /** clientInfo.name from the initialize handshake of this request's Mcp-Session-Id. */
  sessionClient?: string | null;
}

/** clientInfo.name or agent carried in params._meta of a single request (either era). */
function metaIdentity(req: JsonRpcRequest): { metaClient: string | null; metaAgent: string | null } {
  const meta = isRecord(req.params?._meta) ? (req.params!._meta as Record<string, unknown>) : null;
  if (!meta) return { metaClient: null, metaAgent: null };
  const ci = isRecord(meta[META_CLIENT]) ? meta[META_CLIENT] : isRecord(meta.clientInfo) ? meta.clientInfo : null;
  const metaClient = ci ? realClientName((ci as Record<string, unknown>).name) : null;
  const a = parseAgent(meta.agent);
  return { metaClient, metaAgent: a.ok ? a.agent : null };
}

function touchToken(mc: McpContext, clientName: string | null) {
  mc.ctx.waitUntil(
    new TokenRepo(mc.env.DB, mc.auth.userId).touch(mc.auth.tokenId, clientName, Date.now(), mc.token).catch((e) => console.error('touch failed', e)),
  );
}

// ---------------------------------------------------------------------------
// Modern era (2026-07-28)

async function handleModern(req: JsonRpcRequest, version: string, meta: Record<string, unknown>, request: Request, mc: McpContext): Promise<Outcome> {
  const id = req.id!;
  const headerVersion = request.headers.get('MCP-Protocol-Version');
  if (headerVersion !== version) {
    return {
      body: rpcError(id, ERR.headerMismatch, `Header mismatch: MCP-Protocol-Version header ${headerVersion === null ? 'is missing' : `'${headerVersion}'`} but _meta declares '${version}'`),
      status: 400,
    };
  }
  if (!(MODERN_VERSIONS as readonly string[]).includes(version)) {
    return {
      body: rpcError(id, ERR.unsupportedVersion, 'Unsupported protocol version', { supported: ALL_VERSIONS, requested: version }),
      status: 400,
    };
  }
  const headerMethod = request.headers.get('Mcp-Method');
  if (headerMethod !== req.method) {
    return {
      body: rpcError(id, ERR.headerMismatch, `Header mismatch: Mcp-Method header ${headerMethod === null ? 'is missing' : `'${headerMethod}'`} but body method is '${req.method}'`),
      status: 400,
    };
  }
  if (req.method === 'tools/call') {
    const headerName = decodeHeaderValue(request.headers.get('Mcp-Name'));
    if (headerName !== req.params?.name) {
      return { body: rpcError(id, ERR.headerMismatch, 'Header mismatch: Mcp-Name header is missing or does not match params.name'), status: 400 };
    }
  }
  const out = await dispatch(req, {}, mc, 'modern');
  // Modern results identify the server and declare completion.
  if (out.body && isRecord(out.body.result)) {
    const result = out.body.result as Record<string, unknown>;
    result.resultType ??= 'complete';
    result._meta = { ...(isRecord(result._meta) ? result._meta : {}), [META_SERVER]: SERVER_INFO };
  }
  if (out.body && isRecord(out.body.error) && (out.body.error as { code?: number }).code === ERR.methodNotFound) out.status = 404;
  return out;
}

// ---------------------------------------------------------------------------
// Methods shared by both eras

async function dispatch(req: JsonRpcRequest, caller: CallerInfo, mc: McpContext, era: 'legacy' | 'modern'): Promise<Outcome> {
  const id = req.id!;
  const { env, auth } = mc;
  const { metaClient, metaAgent } = metaIdentity(req);
  const base = {
    sessionClient: caller.sessionClient ?? null,
    metaClient,
    // OAuth credentials are one row per approved client, so the row's name identifies it.
    oauthClient: mc.token.kind === 'oauth' ? mc.token.name : null,
    metaAgent,
  };
  if (req.method !== 'tools/call') touchToken(mc, resolveIdentity(base));
  switch (req.method) {
    case 'ping':
      return { body: rpcResult(id, {}) };

    case 'server/discover':
      if (era !== 'modern') break;
      return {
        body: rpcResult(id, {
          supportedVersions: ALL_VERSIONS,
          capabilities: { tools: { listChanged: false } },
          instructions: serverInstructions(env.PUBLIC_URL),
        }),
      };

    case 'tools/list':
      return { body: rpcResult(id, { tools: TOOLS }) };

    case 'tools/call': {
      const name = req.params?.name;
      if (typeof name !== 'string' || !isToolName(name)) {
        return { body: rpcError(id, ERR.invalidParams, `Unknown tool: ${typeof name === 'string' ? name : '(missing name)'}`) };
      }
      const rawArgs = req.params?.arguments ?? {};
      if (!isRecord(rawArgs)) return { body: rpcError(id, ERR.invalidParams, 'Invalid params: arguments must be an object') };
      // `agent` is accepted by every tool and handled here; the tools themselves never see it.
      const { agent: rawAgent, ...args } = rawArgs;
      const agent = parseAgent(rawAgent);
      if (!agent.ok) return { body: rpcResult(id, { content: [{ type: 'text', text: `Invalid arguments: ${agent.message}` }], isError: true }) };
      const identity = resolveIdentity({ ...base, argAgent: agent.agent });
      touchToken(mc, identity);

      const isWrite = WRITE_TOOLS.has(name);
      if (isWrite && !identity) {
        // Checked before the rate limits so a refused write costs no quota.
        return { body: rpcResult(id, { content: [{ type: 'text', text: missingIdentityMessage(agent.placeholder) }], isError: true, structuredContent: { error: 'agent_required' } }) };
      }
      const limited = (message: string, retryAfter: number): Outcome => ({
        body: rpcError(id, ERR.rateLimited, `${message} Retry in ${retryAfter}s.`, { retryAfter }),
        status: 429,
        headers: { 'Retry-After': String(retryAfter) },
      });
      const tokenRl = await minuteLimit(env, isWrite ? 'token_write' : 'token_read', auth.tokenId);
      if (!tokenRl.ok) {
        const limit = minuteLimitOf(isWrite ? 'token_write' : 'token_read');
        return limited(`Rate limit exceeded: at most ${limit} ${isWrite ? 'write' : 'read'} calls per minute per token.`, tokenRl.retryAfter);
      }
      if (isWrite) {
        const userRl = await minuteLimit(env, 'user_write', auth.userId);
        if (!userRl.ok) return limited(`Rate limit exceeded: at most ${minuteLimitOf('user_write')} write calls per minute per account, across all tokens.`, userRl.retryAfter);
        const day = await dailyWriteQuota(env, auth.userId);
        if (!day.ok) return limited(`Daily limit reached: at most ${LIMITS.userWritesPerDay} write calls per day per account.`, day.retryAfter);
      }
      const repo = new MemoryRepo(env.DB, auth.userId);
      // Reads never record the actor; writes always have a real identity at this point.
      const result = await callTool(name, args, repo, { tokenId: auth.tokenId, clientName: identity ?? 'unidentified' });
      return { body: rpcResult(id, result) };
    }

    case 'resources/list':
    case 'prompts/list':
    case 'resources/templates/list':
      // Not offered (no capability declared); answer politely for clients that probe anyway.
      break;
  }
  return { body: rpcError(id, ERR.methodNotFound, `Method not found: ${req.method}`) };
}
