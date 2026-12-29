/**
 * Public, token-free setup guide for AIs: GET /agent.md (text/markdown) and /agent.txt
 * (text/plain). A user can paste one line to any agent ("read <url>/agent.md and set yourself up;
 * the token is …") and the agent has everything it needs. Kept in sync with the copy-to-AI
 * prompts in apps/web/src/lib/agentPrompt.ts and the MCP `instructions` in mcp/tools.ts.
 */
export function agentGuide(publicUrl: string): string {
  const mcp = `${publicUrl}/mcp`;
  // memgate-cli defaults to the hosted instance; self-hosted deployments pass their own URL.
  const hosted = publicUrl === 'https://mem.halfxai.com';
  const urlFlag = hosted ? '' : ` --url ${publicUrl}`;
  const envUrl = hosted ? '' : `, "MEMGATE_URL": "${mcp}"`;
  return `# MemGate: setup and rules for AI agents

MemGate (${publicUrl}) is the user's long-term memory, shared by every AI they use
(Claude, ChatGPT, Cursor, Claude Code, Codex, …) over MCP. One token works for all of them;
each memory records which AI wrote it. Talk to the user in their language.

## 0. First: where are you running?

Pick the connection by where your shell actually is, not by whether you can run commands:

- **A temporary cloud sandbox** (ChatGPT, Claude.ai, Muse, Codex cloud, Gemini web, any hosted
  agent whose container is reset between chats or scheduled runs): do **not** run
  \`memgate-cli login\` or \`setup\`. The sign-in is saved inside that container and is gone the
  next time it is recreated (a scheduled task a few hours later will find it signed out), and
  every new login leaves another token behind. Use a connector instead (section 2, "Chat AIs"):
  the platform keeps the OAuth sign-in and refreshes it itself. If your platform has no
  connector support, tell the user so; do not ask them for a token to paste into the chat.
  Signs you are in one: the user talks to you in a web or mobile chat app, your hostname looks
  like a container id (e.g. \`32eef8d25b32\`), \`/.dockerenv\` exists, or you have no access to the
  user's own files and apps.
- **The user's own computer** (Claude Code, Cursor, Codex CLI, Gemini CLI, Windsurf in their
  terminal or editor, or an SSH session on a server they own): use section 1.

## 1. Connect: one command (agents on the user's own computer)

If you run commands in a terminal on the user's own computer, this is the whole setup:

\`\`\`sh
npx -y memgate-cli setup --yes${urlFlag}
\`\`\`

- It opens the user's browser at ${publicUrl}/cli/authorize; the user clicks 授权 / Authorize
  (signing in with GitHub first if needed). Relay the link it prints in case the browser does not open.
- Over SSH or on a machine without a browser it switches to a device code: it prints an
  8-character code and ${publicUrl}/device. Tell the user to open that page on any device and
  enter the code. (Force this with \`--device\`.)
- It then detects Claude Code, Cursor, Codex, Claude Desktop, Windsurf and Gemini CLI and adds a
  \`memgate\` MCP server to each (\`npx -y memgate-cli\`, a local stdio bridge). The token is
  stored only in \`~/.config/memgate/credentials.json\` (mode 0600); no client config contains it.
  Existing config files are backed up first and other settings are left alone. Running it again
  changes nothing.
- When it finishes, tell the user which apps to restart (it prints them). Claude Code picks the
  server up in new sessions.
- Other commands: \`npx memgate-cli login\` (sign in only), \`npx memgate-cli whoami\`,
  \`npx memgate-cli logout\` (revokes this computer's token).

## 2. Connect without a terminal

### Clients that sign in with MCP OAuth themselves (no token)
Add the remote server and let the client run the browser sign-in:

- Claude Code: \`claude mcp add --transport http --scope user memgate ${mcp}\`, then \`/mcp\` → memgate → Authenticate.
- Codex: \`codex mcp add memgate --url ${mcp}\`, then \`codex mcp login memgate\`.
- Cursor: add \`"memgate": { "url": "${mcp}" }\` to \`mcpServers\` in \`~/.cursor/mcp.json\`, then sign in from Cursor's MCP settings.

### Chat AIs and hosted agents (Claude.ai, ChatGPT, Muse, …)
This is also the right path for any agent in a temporary cloud sandbox (see section 0).
The user adds a custom connector with the URL \`${mcp}\` and signs in (OAuth; no token needed):
Claude.ai: Settings → Connectors → Add custom connector.
ChatGPT (web only, not the mobile app): open chatgpt.com/plugins → + → Add custom MCP server,
Server URL as above, authentication OAuth, then Create. (No developer mode switch any more.)
If you cannot see tools named \`memory_*\`, remind the user to add the connector first.

### Fallback: a token pasted into the config
Use this only when none of the above works. The user creates a token (starts with \`mg_sk_\`) at
${publicUrl}/tokens. Never save the token in memory, never echo it back in full, and never commit
it to a repository.

- MCP endpoint (Streamable HTTP): \`${mcp}\`, header \`Authorization: Bearer <TOKEN>\`, server name \`memgate\`.

Claude Code:
\`\`\`sh
claude mcp add --transport http --scope user memgate ${mcp} --header "Authorization: Bearer <TOKEN>"
\`\`\`

Cursor (~/.cursor/mcp.json, merge into "mcpServers"):
\`\`\`json
{ "mcpServers": { "memgate": { "url": "${mcp}", "headers": { "Authorization": "Bearer <TOKEN>" } } } }
\`\`\`

Codex (~/.codex/config.toml):
\`\`\`toml
[mcp_servers.memgate]
url = "${mcp}"
http_headers = { Authorization = "Bearer <TOKEN>" }
\`\`\`

Gemini CLI (~/.gemini/settings.json, merge into "mcpServers"):
\`\`\`json
{ "mcpServers": { "memgate": { "httpUrl": "${mcp}", "headers": { "Authorization": "Bearer <TOKEN>" } } } }
\`\`\`

Stdio-only clients (Claude Desktop, Windsurf, Zed, …):
\`\`\`json
{ "mcpServers": { "memgate": { "command": "npx", "args": ["-y", "memgate-cli"], "env": { "MEMGATE_TOKEN": "<TOKEN>"${envUrl} } } } }
\`\`\`

After adding it, reload MCP servers if your client needs that (or tell the user exactly what to
restart), then call \`memory_brief\` to verify and tell the user the result in one sentence.

## 3. Rules (every AI, every conversation)

1. At the start of a conversation call \`memory_brief\` once.
2. Before answering anything about the user's preferences, projects, habits, history or people,
   call \`memory_search\` (1–4 short keywords).
3. Save only durable, reusable facts with \`memory_upsert\`: \`topic\` (lowercase slug such as
   \`work-prefs\`), a short \`title\`, and clear self-contained \`content\`. Skip one-off details and small talk.
4. Always pass \`agent: "<your product name>"\` (e.g. "Claude", "ChatGPT", "Cursor", "Claude Code",
   "Codex") to \`memory_upsert\` and \`memory_archive\`. Writes from an AI that cannot be
   identified are refused. If your client sent clientInfo, MemGate records "client · agent"
   unless both name the same product.
5. Update instead of duplicating: search first; the same \`topic\` + \`title\` (or the memory's \`id\`) updates it.
6. When a fact is outdated or wrong, call \`memory_archive\` with its \`id\` and a short \`reason\`.
7. Never store secrets: passwords, API keys, tokens, private keys, ID or card numbers. They are rejected.
8. When you save or archive something, tell the user in one short sentence.

The user can read, export and delete everything in their console at ${publicUrl}.
`;
}
