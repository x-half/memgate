/**
 * Who is writing? One universal mg_sk_ token may be shared by every AI the user has, so the
 * token alone does not say which AI wrote a memory. Every write must carry a real client
 * identity; reads do not need one.
 *
 * Sources (first match wins for the *client* part):
 *   1. clientInfo.name from the initialize handshake, bound to a valid Mcp-Session-Id
 *   2. params._meta clientInfo on the call (2026-07-28 key or plain `clientInfo`)
 *   3. the OAuth client the user approved (OAuth credentials are one row per client)
 * Explicit agent name (refines or supplies the identity):
 *   4. the `agent` tool argument, else params._meta.agent
 *
 * Rule for combining them, chosen to keep the record truthful and readable:
 *   - client only            → client               ("claude-code")
 *   - agent only             → agent                ("Pickle")
 *   - both, same product     → the agent's spelling ("claude-code" + "Claude Code" → "Claude Code")
 *     (same = equal or one contains the other, ignoring case, spaces, "-", "_", ".", "·")
 *   - both, different        → "client · agent"     ("mcp-remote · Pickle")
 *   - neither                → writes are refused with a fix-it message; reads still work.
 * Placeholder names (unknown, client, mcp, test, none, null, …) never count as an identity.
 */

const PLACEHOLDERS = new Set([
  'unknown',
  'client',
  'mcp',
  'test',
  'none',
  'null',
  'undefined',
  'anonymous',
  'n/a',
  'na',
  'mcp-client',
  'mcp client',
  'agent',
  'ai',
  'your name',
  'your product name',
  '你的名字',
  '你的产品名',
  '未知',
]);

/** True for empty/whitespace and placeholder names, including the legacy "unknown (token …)" records. */
export function isPlaceholderName(v: string): boolean {
  const s = v.trim().toLowerCase();
  if (!s) return true;
  if (PLACEHOLDERS.has(s)) return true;
  if (/^unknown\s*\(/.test(s)) return true; // records written before this rule
  if (/^<.*>$/.test(s)) return true; // "<your product name>" copied literally
  return false;
}

/** Sanitise a self-reported client name (control chars and angle brackets dropped, ≤ 64 code points). */
export function cleanClientName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001F\u007F<>]/g, '').replace(/\s+/g, ' ').trim();
  return s ? [...s].slice(0, 64).join('') : null;
}

/** A client name that can serve as identity, or null. */
export function realClientName(v: unknown): string | null {
  const s = cleanClientName(v);
  return s && !isPlaceholderName(s) ? s : null;
}

export const AGENT_MAX = 40;
// Unicode letters/digits (+ combining marks for scripts that need them), space . - _ ·
const AGENT_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._\-·]*$/u;
// eslint-disable-next-line no-control-regex
const AGENT_CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;

export type AgentParse = { ok: true; agent: string | null; placeholder: boolean } | { ok: false; message: string };

/**
 * Validates the optional `agent` argument. Absent, empty/whitespace and placeholder values give
 * agent: null (they never count as identity); malformed values are an error.
 */
export function parseAgent(v: unknown): AgentParse {
  if (v === undefined || v === null) return { ok: true, agent: null, placeholder: false };
  if (typeof v !== 'string') return { ok: false, message: 'agent must be a string: your product name, e.g. "Claude" or "Cursor".' };
  if (AGENT_CONTROL.test(v)) return { ok: false, message: 'agent cannot contain control or invisible characters.' };
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s) return { ok: true, agent: null, placeholder: true };
  if ([...s].length > AGENT_MAX) return { ok: false, message: `agent must be at most ${AGENT_MAX} characters, e.g. "Claude Code".` };
  if (!AGENT_RE.test(s)) {
    if (isPlaceholderName(s)) return { ok: true, agent: null, placeholder: true };
    return { ok: false, message: 'agent may only contain letters, digits, spaces and . - _ · and must start with a letter or digit, e.g. "Claude Code".' };
  }
  if (isPlaceholderName(s)) return { ok: true, agent: null, placeholder: true };
  return { ok: true, agent: s, placeholder: false };
}

const norm = (s: string) => s.toLowerCase().replace(/[\s\-_.·]+/g, '');

/** Combines the client part and the explicit agent per the rule above; null when neither exists. */
export function combineIdentity(client: string | null, agent: string | null): string | null {
  if (!client) return agent;
  if (!agent) return client;
  const c = norm(client);
  const a = norm(agent);
  if (c && a && (c === a || c.includes(a) || a.includes(c))) return agent;
  return [...`${client} · ${agent}`].slice(0, 64).join('');
}

export interface IdentityInputs {
  sessionClient?: string | null;
  metaClient?: string | null;
  oauthClient?: string | null;
  argAgent?: string | null;
  metaAgent?: string | null;
}

export function resolveIdentity(i: IdentityInputs): string | null {
  const client = realClientName(i.sessionClient) ?? realClientName(i.metaClient) ?? realClientName(i.oauthClient);
  const agent = i.argAgent ?? i.metaAgent ?? null;
  return combineIdentity(client, agent);
}

/** The tool error returned when a write cannot be attributed. */
export function missingIdentityMessage(placeholderGiven: boolean): string {
  return [
    'MemGate 需要知道是哪个 AI 在写入，本次没有保存。' +
      (placeholderGiven ? '「unknown」「test」这类占位名不算身份。' : '') +
      '请在这次调用的参数里加上 agent: "<你的产品名，如 Claude / Cursor / ChatGPT / Pickle>" 后重试；或使用带 clientInfo 的 initialize 会话。',
    'MemGate needs to know which AI is writing; nothing was saved.' +
      (placeholderGiven ? ' Placeholder names such as "unknown" or "test" do not count.' : '') +
      ' Retry this call with the argument agent: "<your product name, e.g. Claude, Cursor, ChatGPT, Pickle>", or use a session whose initialize sent clientInfo.',
  ].join('\n');
}
