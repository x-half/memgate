/**
 * Public, token-free setup guide for AIs: GET /agent.md (text/markdown) and /agent.txt
 * (text/plain). A user can paste one line to any agent ("read <url>/agent.md and set yourself up;
 * the token is …") and the agent has everything it needs. Kept in sync with the copy-to-AI
 * prompts in apps/web/src/lib/agentPrompt.ts and the MCP `instructions` in mcp/tools.ts.
 */
export function agentGuide(publicUrl: string): string {
  const mcp = `${publicUrl}/mcp`;
  return `# MemGate: setup and rules for AI agents

MemGate (${publicUrl}) is the user's long-term memory, shared by every AI they use
(Claude, ChatGPT, Cursor, Claude Code, Codex, …) over MCP. One token works for all of them;
each memory records which AI wrote it. Talk to the user in their language.

## 1. Connect (agents that can edit their own config)

You need the user's token, which starts with \`mg_sk_\`. The user gives it to you; if not, ask
them to create one at ${publicUrl}/tokens. Never save the token in memory, never echo it back in
full, and never commit it to a repository.

- MCP endpoint (Streamable HTTP): \`${mcp}\`
- Header: \`Authorization: Bearer <TOKEN>\`
- Clients that only speak stdio: bridge with \`npx -y mcp-remote ${mcp} --header "Authorization: Bearer <TOKEN>"\`,
  or MemGate's own bridge \`memgate-cli\` (env \`MEMGATE_TOKEN=<TOKEN>\`; built from the repo, not yet on npm).

Use the server name \`memgate\`. Exact config for common clients:

### Claude Code
\`\`\`sh
claude mcp add --transport http --scope user memgate ${mcp} --header "Authorization: Bearer <TOKEN>"
\`\`\`

### Cursor (~/.cursor/mcp.json, merge into "mcpServers")
\`\`\`json
{ "mcpServers": { "memgate": { "url": "${mcp}", "headers": { "Authorization": "Bearer <TOKEN>" } } } }
\`\`\`

### Codex (~/.codex/config.toml)
\`\`\`toml
[mcp_servers.memgate]
url = "${mcp}"
http_headers = { Authorization = "Bearer <TOKEN>" }
\`\`\`

### Gemini CLI (~/.gemini/settings.json, merge into "mcpServers")
\`\`\`json
{ "mcpServers": { "memgate": { "httpUrl": "${mcp}", "headers": { "Authorization": "Bearer <TOKEN>" } } } }
\`\`\`

### Claude Desktop, Windsurf, Zed and other stdio clients
\`\`\`json
{ "mcpServers": { "memgate": { "command": "npx", "args": ["-y", "mcp-remote", "${mcp}", "--header", "Authorization: Bearer <TOKEN>"] } } }
\`\`\`

### Any other MCP client or custom agent
Add a remote MCP server with URL \`${mcp}\` and header \`Authorization: Bearer <TOKEN>\`.
If it only supports stdio, use the mcp-remote bridge shown above.

After adding it, reload MCP servers if your client needs that (or tell the user exactly what to
restart), then call \`memory_brief\` to verify and tell the user the result in one sentence.

## 2. Connect (chat AIs: Claude.ai, ChatGPT)

The user adds a custom connector with the URL \`${mcp}\` and signs in (OAuth; no token needed):
Claude.ai: Settings → Connectors → Add custom connector.
ChatGPT: Settings → Apps & Connectors → Advanced → Developer mode → Create.
If you cannot see tools named \`memory_*\`, remind the user to add the connector first.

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
