/**
 * "Copy to AI" prompts: pasted by the user into any AI so it can set itself up (agents that edit
 * their own config) or simply follow the rules (chat AIs connected through a connector).
 * Kept in sync with the public guide served at /agent.md (apps/worker/src/agentGuide.ts) and
 * the MCP `instructions` (apps/worker/src/mcp/tools.ts).
 */
export type PromptKind = 'agent' | 'chat';

/** The hosted instance memgate-cli talks to by default (no --url needed). */
const DEFAULT_ORIGIN = 'https://mem.halfxai.com';

/** True when `token` is a real mg_sk_ token rather than a placeholder. */
export const isRealToken = (token: string | null | undefined): token is string => !!token && /^mg_sk_[0-9A-Za-z]{43}$/.test(token);

const rulesZh = (example: string) => [
  '1. 每次对话开始先调用 memory_brief。',
  '2. 回答涉及我的偏好、项目、习惯或身边的人之前，先用 memory_search 搜索。',
  '3. 只保存以后还用得上的长期事实：用 memory_upsert，传 topic（小写短横线，如 work-prefs）、简短的 title 和写清楚的 content。',
  `4. 每次调用 memory_upsert / memory_archive 都传 agent: "<你的产品名，如 ${example}>"。`,
  '5. 先搜再写：相同 topic + title 会更新原来那条，不要重复新建。',
  '6. 过时或错误的记忆用 memory_archive 归档，并写明 reason。',
  '7. 绝不保存密码、密钥、令牌、证件号等敏感信息。',
  '8. 保存或归档后，用一句话告诉我。',
];

const rulesEn = (example: string) => [
  '1. Call memory_brief once at the start of every conversation.',
  "2. Before answering anything about my preferences, projects, habits or people, call memory_search.",
  '3. Save only durable, reusable facts with memory_upsert: a topic (lowercase slug such as work-prefs), a short title and clear content.',
  `4. Always pass agent: "<your product name, e.g. ${example}>" to memory_upsert and memory_archive.`,
  '5. Search before writing: the same topic + title updates the existing memory; never duplicate.',
  '6. Archive outdated or wrong memories with memory_archive and a reason.',
  '7. Never store passwords, keys, tokens, ID numbers or anything secret.',
  '8. After saving or archiving, tell me in one sentence.',
];

export function buildAgentPrompt(opts: { origin: string; token?: string | null; lang: 'zh' | 'en'; kind: PromptKind }): string {
  const { origin, lang, kind } = opts;
  const mcp = `${origin}/mcp`;
  const real = isRealToken(opts.token);
  const zh = lang === 'zh';

  if (kind === 'chat') {
    return zh
      ? [
          `你已通过连接器接入 MemGate：我的长期记忆，Claude、ChatGPT、Cursor 等所有 AI 共用一份。如果你看不到 memory_ 开头的工具，提醒我先在设置里添加连接器 ${mcp}。请遵守：`,
          ...rulesZh('Claude / ChatGPT'),
        ].join('\n')
      : [
          `You are connected to MemGate through a connector: my long-term memory, shared by every AI I use (Claude, ChatGPT, Cursor, …). If you can't see tools named memory_*, remind me to add the connector ${mcp} in settings first. Rules:`,
          ...rulesEn('Claude, ChatGPT'),
        ].join('\n');
  }

  const T = real ? opts.token! : zh ? '<你的令牌>' : '<YOUR_TOKEN>';
  if (zh) {
    return [
      `请为你自己接入 MemGate（我的长期记忆，所有 AI 共用一份），然后按下面的规则使用它。完整说明：${origin}/agent.md（能联网就先读一遍）。`,
      '',
      '一、接入（首选：一条命令，不用令牌）',
      `如果你运行在我自己的电脑上（Claude Code、Cursor、Codex CLI 这类），运行：npx -y memgate-cli setup --yes${origin === DEFAULT_ORIGIN ? '' : ` --url ${origin}`}`,
      '它会打开我的浏览器，我点「授权」即可（SSH 或没有浏览器时，它会显示一个 8 位代码，告诉我去哪里输入）。然后它会给这台电脑上的 Claude Code、Cursor、Codex、Claude Desktop、Windsurf、Gemini CLI 接好 MemGate，配置里不写令牌。命令运行期间把它打印的链接或代码转告我；跑完后告诉我需要重启哪些应用。',
      '',
      `如果你运行在云端临时沙箱里（ChatGPT、Claude.ai、Muse 等网页 AI 或托管 Agent），不要运行 memgate-cli login / setup：登录状态存在临时容器里，容器重建后就没了。请提醒我在设置里添加连接器 ${mcp}（OAuth 登录，不用令牌）。`,
      '',
      `不能运行命令时，才手动配置（服务名 memgate；远程 MCP 地址 ${mcp}；请求头 Authorization: Bearer <令牌>）：`,
      real
        ? `令牌：${T}（不要把令牌写进记忆、代码仓库或回复里）`
        : `令牌向我要（我在 ${origin}/tokens 创建），不要把令牌写进记忆、代码仓库或回复里。`,
      `- Claude Code：claude mcp add --transport http --scope user memgate ${mcp} --header "Authorization: Bearer ${T}"`,
      `- Cursor：在 ~/.cursor/mcp.json 的 mcpServers 里加入 "memgate": { "url": "${mcp}", "headers": { "Authorization": "Bearer ${T}" } }`,
      `- Codex：在 ~/.codex/config.toml 加入 [mcp_servers.memgate]，url = "${mcp}"，http_headers = { Authorization = "Bearer ${T}" }`,
      `- 其他客户端：添加远程 MCP 服务器（同上地址和请求头）；只支持 stdio 的，用 npx -y mcp-remote ${mcp} --header "Authorization: Bearer ${T}"`,
      '接好后如果需要重新加载 MCP，告诉我要重启什么；然后调用 memory_brief 验证，用一句话告诉我结果。',
      '',
      '二、使用规则',
      ...rulesZh('Claude Code / Cursor / Codex'),
    ].join('\n');
  }
  return [
    `Set yourself up with MemGate (my long-term memory, shared by every AI I use), then follow the rules below. Full guide: ${origin}/agent.md (read it first if you can browse).`,
    '',
    '1) Connect (preferred: one command, no token)',
    `If you run on my own computer (Claude Code, Cursor, Codex CLI and the like), run: npx -y memgate-cli setup --yes${origin === DEFAULT_ORIGIN ? '' : ` --url ${origin}`}`,
    'It opens my browser and I click Authorize (over SSH or without a browser it shows an 8-character code and where to enter it). It then connects Claude Code, Cursor, Codex, Claude Desktop, Windsurf and Gemini CLI on this computer, with no token in any config file. Relay the link or code it prints while it runs; afterwards tell me which apps to restart.',
    '',
    `If you run in a temporary cloud sandbox (ChatGPT, Claude.ai, Muse or another hosted agent), do not run memgate-cli login / setup: the sign-in lives in the container and is lost when it is recreated. Remind me to add the connector ${mcp} in settings instead (OAuth, no token).`,
    '',
    `Only if you cannot run commands, configure by hand (server name memgate; remote MCP URL ${mcp}; header Authorization: Bearer <token>):`,
    real
      ? `Token: ${T} (never put it in memory, in a repository or in your replies)`
      : `Ask me for the token (I create it at ${origin}/tokens). Never put it in memory, in a repository or in your replies.`,
    `- Claude Code: claude mcp add --transport http --scope user memgate ${mcp} --header "Authorization: Bearer ${T}"`,
    `- Cursor: add "memgate": { "url": "${mcp}", "headers": { "Authorization": "Bearer ${T}" } } to mcpServers in ~/.cursor/mcp.json`,
    `- Codex: add [mcp_servers.memgate] with url = "${mcp}" and http_headers = { Authorization = "Bearer ${T}" } to ~/.codex/config.toml`,
    `- Other clients: add a remote MCP server with the same URL and header; stdio-only clients use npx -y mcp-remote ${mcp} --header "Authorization: Bearer ${T}"`,
    'If MCP servers need a reload, tell me what to restart; then call memory_brief to verify and tell me the result in one sentence.',
    '',
    '2) Rules',
    ...rulesEn('Claude Code, Cursor, Codex'),
  ].join('\n');
}

/** One-line version for agents that can read a URL. */
export function buildShortPrompt(opts: { origin: string; token?: string | null; lang: 'zh' | 'en' }): string {
  const flag = opts.origin === DEFAULT_ORIGIN ? '' : ` --url ${opts.origin}`;
  if (opts.lang === 'zh') {
    return `读取 ${opts.origin}/agent.md，按里面的说明接入 MemGate 并遵守使用规则。在我自己的电脑上就运行 npx -y memgate-cli setup --yes${flag}（会打开浏览器，我点「授权」即可）；如果你在云端临时沙箱里（ChatGPT、Claude.ai 等），别用命令行登录，提醒我添加连接器。`;
  }
  return `Read ${opts.origin}/agent.md, connect MemGate as it says and follow its rules. On my own computer run npx -y memgate-cli setup --yes${flag} (it opens my browser; I click Authorize); in a temporary cloud sandbox (ChatGPT, Claude.ai, …) don't sign in from the command line, remind me to add the connector instead.`;
}
