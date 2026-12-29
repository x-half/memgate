# MemGate

[中文](#中文) · [English](#english)

---

## 中文

**一份记忆，所有 AI 共享。** MemGate 是一个开源的 AI 记忆网关：Claude、ChatGPT、Cursor、Claude Code、Codex 等通过 [MCP](https://modelcontextprotocol.io) 读写同一份长期记忆；你在只读控制台里查看、搜索、导出与删除。整个服务是一个 Cloudflare Worker（D1 + KV），几分钟即可部署到你自己的账号。

### 功能

- **远程 MCP 服务器**（Streamable HTTP，`/mcp`）：同时支持传统 `initialize` 会话握手（2025-06-18 及更早）与 2026-07-28 无状态模式。
- **五个工具**：`memory_brief`（对话开始时的紧凑快照）、`memory_search`、`memory_read_topic`、`memory_upsert`、`memory_archive`。
- **两种接入方式**：网页端 AI（Claude.ai、ChatGPT）走 OAuth 2.1（动态客户端注册 + PKCE + 同意页）；本地工具用控制台签发的 `mg_sk_` Bearer 令牌，或通过 `memgate-cli` stdio 桥接。
- **中文全文检索**：SQLite FTS5 trigram 分词；少于 3 个字的查询走转义后的 `LIKE`；自然语言问题用 CJK 二元组打分兜底。
- **敏感信息拦截**：API 密钥、令牌、私钥、银行卡号、身份证号等在入库前被拒绝，并提示 AI 先脱敏。
- **只读控制台**（React + Vite，中英双语）：浏览/搜索/导出（JSON、Markdown）记忆，删除单条记忆，管理令牌与 OAuth 授权，查看只增不改的审计日志，注销账号。
- **审计**：每次写入、归档、删除、令牌与授权变更都记录来源令牌与客户端名；审计表由数据库触发器保证只增不改。
- **租户隔离**：所有查询都在仓储层绑定 `user_id`；令牌只存 SHA-256 哈希。
- **限流与配额**：按令牌与按账号的读写频率、每日写入配额、存储与条数上限、按 IP（IPv6 按 /64）的登录与客户端注册、控制台写操作（见下文「配额与容量」）。

### 架构

```mermaid
flowchart LR
  subgraph Clients["AI 客户端"]
    W["Claude.ai / ChatGPT<br/>(OAuth 2.1)"]
    L["Claude Code / Cursor<br/>(Bearer mg_sk_)"]
    C["Codex / 其他 stdio 客户端<br/>(memgate-cli)"]
  end
  subgraph Worker["Cloudflare Worker: memgate"]
    MCP["/mcp<br/>MCP Streamable HTTP"]
    OA["/authorize /token /register<br/>/.well-known/*"]
    API["/api/*<br/>控制台 API（无记忆写入接口）"]
    SPA["静态资源<br/>控制台 SPA"]
  end
  D1[("D1<br/>memories + FTS5<br/>tokens · sessions · audit")]
  KV[("KV<br/>OAuth 授权与令牌")]
  GH["GitHub OAuth<br/>(控制台登录)"]
  U["你（浏览器）"]
  W --> OA --> MCP
  L --> MCP
  C -- stdio --> CLI["memgate-cli"] --> MCP
  MCP --> D1
  OA --> KV
  U --> SPA --> API --> D1
  API -.登录.-> GH
```

```
apps/worker   Cloudflare Worker（Hono + @cloudflare/workers-oauth-provider），D1 迁移，vitest
apps/web      控制台 SPA（React + Vite + Tailwind），构建产物作为 Worker 静态资源
packages/cli  memgate-cli：本地 stdio MCP 服务器，转发到远程 /mcp
scripts       e2e.mjs（端到端测试）、seed-demo.mjs（示例数据）
```

### 自托管

需要：Node.js ≥ 20、Cloudflare 账号、`wrangler` 已登录（`npx wrangler login`）。

```bash
git clone https://github.com/x-half/memgate.git && cd memgate
npm install

# 1. 创建 D1 与 KV，把返回的 id 填进 apps/worker/wrangler.jsonc
npx wrangler d1 create memgate
npx wrangler kv namespace create OAUTH_KV

# 2. 修改 apps/worker/wrangler.jsonc：
#    d1_databases[0].database_id、kv_namespaces[0].id
#    vars.PUBLIC_URL = 你的公开地址（例如 https://memgate.<子域>.workers.dev，不带末尾斜杠）
#    vars.REPO_URL（可选）

# 3. 执行数据库迁移
cd apps/worker && npx wrangler d1 migrations apply memgate --remote && cd ../..

# 4. 创建 GitHub OAuth App（Settings → Developer settings → OAuth Apps）
#    Homepage URL:              <PUBLIC_URL>
#    Authorization callback URL: <PUBLIC_URL>/auth/github/callback
#    然后设置密钥：
cd apps/worker
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
cd ../..

# 5. 构建控制台并部署
npm run deploy
```

注意：

- **生产环境绝不要设置 `DEV_LOGIN`。** 即使误设，开发登录也只在 `PUBLIC_URL` 为 localhost 时生效。
- 每日定时任务（`17 3 * * *` UTC）清理过期会话、MCP 会话、限流计数、登录状态与过期的 OAuth 数据，并按保留策略修剪审计日志。
- 本地开发：`cp apps/worker/.dev.vars.example apps/worker/.dev.vars`，然后 `npm run dev`（http://localhost:8787，`/auth/dev` 可免 GitHub 登录）。测试：`npm test`；端到端：`node scripts/e2e.mjs http://localhost:8787`。

### 最快接入：一条命令（本机 AI 工具）

```bash
npx -y memgate-cli setup
```

1. 打开浏览器到 `/cli/authorize`，你点「授权」（没登录会先用 GitHub 登录）；终端用 PKCE 回环流程拿到一个普通的 `mg_sk_` 令牌（名为 `CLI · <主机名>`），只保存在 `~/.config/memgate/credentials.json`（0600；Windows 为 `%APPDATA%\memgate`）。
2. 检测本机的 Claude Code、Cursor、Codex、Claude Desktop、Windsurf、Gemini CLI，逐个询问后写入 `memgate` 服务器（`--yes` 全部同意）。写入的是本地桥接 `npx -y memgate-cli`，它读取上面的凭据，**任何客户端配置文件里都没有令牌**。改动前会备份原文件，其他配置原样保留，重复运行不会改动任何东西。
3. 按提示重启对应应用即可。

在 SSH 或没有浏览器的机器上会自动改用设备码：终端显示 8 位代码，在任意设备打开 `<PUBLIC_URL>/device` 输入并授权（也可用 `--device` 强制）。其他命令：`npx memgate-cli login`（只登录）、`whoami`（查看账号）、`logout`（在服务器撤销本机令牌并删除凭据）。`--oauth` 让 Claude Code / Cursor / Codex 改用远程地址并由客户端自己走 MemGate 的 OAuth 登录。自托管实例加 `--url https://你的域名`。

能运行命令的 AI（Claude Code、Codex 等）收到「复制给 AI 的提示词」后会直接运行 `npx -y memgate-cli setup --yes`，你只需要在浏览器里点「授权」。

### 一个令牌，所有 AI 共用

一个 `mg_sk_` 令牌可以同时给 Claude Code、Cursor、Codex 等所有 AI 用；每条记忆仍然记下是**哪个 AI** 写的。只有想按设备分别撤销时才需要多个令牌。控制台「访问令牌」表格会列出每个令牌被哪些 AI 用过。

**写入必须带身份。** `memory_upsert`、`memory_archive` 等写入工具会先确定写入方是谁，确定不了就拒绝（返回 `isError` 的工具结果，告诉 AI 怎么改），读取工具不受影响。身份来源按优先级：

1. 本会话 `initialize` 握手里的 `clientInfo.name`（绑定到有效的 `Mcp-Session-Id`）；
2. 本次调用 `params._meta` 里的 `clientInfo.name`（2026-07-28 规范的 `io.modelcontextprotocol/clientInfo` 或 `clientInfo`）；
3. OAuth 授权对应的客户端名称（网页端 AI）；
4. 调用参数里的 `agent`（或 `_meta.agent`）：AI 自报的产品名，1–40 个字符，只允许字母、数字、空格和 `. - _ ·`。

组合规则：只有客户端 → 记客户端名；只有 `agent` → 记 `agent`；两者都有且是同一个产品（忽略大小写与空格、`-`、`_`、`.`、`·` 后相等或互相包含）→ 记 `agent` 的写法（`claude-code` + `Claude Code` → `Claude Code`）；两者不同 → 记 `客户端 · agent`（`mcp-remote · Pickle`）。`unknown`、`client`、`mcp`、`test`、`none`、`null`、空白等占位名一律不算身份。规则之前写入的 `unknown (token …)` 记忆保持原样，控制台显示为「未知来源」。

**复制给 AI 的提示词。** 控制台（新建令牌弹窗、访问令牌页）和首页「接入」都有一键复制的提示词：发给能运行命令或改自己配置的 AI（Claude Code、Cursor、Codex 等），它会运行 `npx -y memgate-cli setup --yes`（不能运行命令时才用令牌手动配置）、调用 `memory_brief` 验证并按规则使用；网页聊天 AI（Claude.ai、ChatGPT）则在添加连接器后粘贴规则版。公开说明（不含令牌）在 `<PUBLIC_URL>/agent.md`（纯文本版 `/agent.txt`），所以最短的提示词是：「读取 https://mem.halfxai.com/agent.md，按其中步骤为你自己接入 MemGate；令牌是 mg_sk_…」。同样的使用规则也放在 MCP `initialize` 结果的 `instructions` 里，每个接入的 AI 都会自动收到。

### 客户端配置（手动，使用令牌）

下文的 `https://memgate.example.workers.dev` 换成你的 `PUBLIC_URL`；`mg_sk_...` 在控制台「访问令牌」页创建（只显示一次）。

**Claude Code**

```bash
claude mcp add --transport http memgate https://memgate.example.workers.dev/mcp \
  --header "Authorization: Bearer mg_sk_..."
```

**Cursor**（`~/.cursor/mcp.json`）

```json
{
  "mcpServers": {
    "memgate": {
      "url": "https://memgate.example.workers.dev/mcp",
      "headers": { "Authorization": "Bearer mg_sk_..." }
    }
  }
}
```

**Codex**（`~/.codex/config.toml`，远程 MCP）

```toml
[mcp_servers.memgate]
url = "https://memgate.example.workers.dev/mcp"
http_headers = { Authorization = "Bearer mg_sk_..." }
```

**Claude.ai 自定义连接器**：Settings → Connectors → Add custom connector，填入 `https://memgate.example.workers.dev/mcp`，按提示登录 MemGate 并在同意页点「允许访问」。授权会出现在控制台「访问令牌」列表中，可随时撤销。

**ChatGPT 连接器**（只能在网页版添加，手机 App 不行）：打开 chatgpt.com/plugins → 点 + → Add custom MCP server，MCP 服务器地址填 `https://memgate.example.workers.dev/mcp`，认证方式选 OAuth，随后同样完成登录与授权。（具体菜单名称随 ChatGPT 版本变化。）

**memgate-cli**（任何支持 stdio 的 MCP 客户端）

```json
{
  "mcpServers": {
    "memgate": {
      "command": "npx",
      "args": ["-y", "memgate-cli"],
      "env": {
        "MEMGATE_TOKEN": "mg_sk_...",
        "MEMGATE_URL": "https://memgate.example.workers.dev/mcp"
      }
    }
  }
}
```

`npx memgate-cli --check` 可测试连接。memgate-cli 尚未发布到 npm 时，可先 `npm run build -w packages/cli`，然后把 `command` 改为 `node`，`args` 改为 `["/绝对路径/memgate/packages/cli/dist/index.js"]`。

### 配额与容量

为了让一个账号无法拖垮共享的免费 D1，服务端强制以下上限（`apps/worker/src/lib/limits.ts`）：

| 项目 | 上限 |
|---|---|
| 记忆总数（含已归档） / 有效记忆 | 5,000 / 2,000 |
| 记忆存储（标题 + 内容 + 标签） | 每账号 10 MB |
| 写入频率 | 每令牌 60 次/分钟，每账号 120 次/分钟（跨令牌），每账号 2,000 次/天 |
| 读取频率 | 每令牌 600 次/分钟 |
| 有效令牌 + 网页授权 | 25 个（已撤销的最多保留 60 行，更早的自动清理） |
| MCP 会话 | 同一令牌 + 客户端复用会话；每令牌最多 20 个；`initialize` 每令牌 30 次/分钟 |
| 审计日志 | 保留 180 天，每账号最多 50,000 条（每日定时清理最旧的） |

每分钟限流用 Workers Rate Limiting 绑定（`wrangler.jsonc` 的 `ratelimits`，不消耗 D1 写入，按 Cloudflare 机房近似计数）；每日写入配额与总量上限在 D1 中严格计数。

**容量估算（免费套餐）。** D1 免费额度为每天 10 万行写入、500 万行读取。一次读工具调用约 0–1 行写入，一次写入调用约 5–8 行写入（记忆行、FTS 索引、审计、用量计数、每日配额），因此整个平台每天大约能承受 1.2–2 万次写入调用，读调用远多于此。超出后 D1 会拒绝写入直到次日重置；用户多了请升级到 Workers 付费套餐。

### 备份

```bash
node scripts/backup.mjs --out backups/$(date +%F)
```

会生成：`memgate.sqlite3.sql`（`wrangler d1 export --compatibility sqlite3_cli_only` 的完整转储，含 FTS5 虚拟表，可还原到本地 SQLite ≥ 3.50 文件，D1 无法直接导入）、`json/<表>.json`（基础表逐行导出）和 `restore.sql`（可导入 D1 的 INSERT 语句）。还原到新的 D1：先 `npx wrangler d1 migrations apply <db> --remote`，再 `npx wrangler d1 execute <db> --remote --file backups/…/restore.sql`；触发器会在插入时重建全文索引与用量计数。OAuth 授权存在 KV 中，不在备份范围内，还原后网页端 AI 重新授权即可。备份含明文记忆，请像数据库本身一样妥善保管。

D1 自带 Time Travel（可回到过去 30 天内的任意时间点），这是备份之外的第二道保险。

### 没有配置 GitHub 登录时

控制台登录依赖 GitHub OAuth App（`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`）。没有配置时，站点会如实说明「暂未开放登录」，首页按钮指向本自托管指南；`/mcp` 与 OAuth 元数据照常工作，但没人能签发令牌或完成授权。设置两个密钥后无需重新部署代码，GitHub 登录立即可用。

### 安全模型（坦诚说明）

- **明文存储。** 记忆以明文存放在 D1 中，以便全文检索。没有端到端加密。
- **运营者可以读取。** 部署者（以及能访问该 Cloudflare 账号的人）在技术上可以读取所有用户的记忆。如果你在意这一点，请自托管。
- **客户端名称是自报的。** 审计日志与记忆上的「来自 Claude Code」等来源来自 MCP `clientInfo`、OAuth 客户端自行注册的名称或 AI 传入的 `agent` 参数，MemGate 无法验证。能够追溯的是**令牌**：每条写入都绑定到具体的令牌或 OAuth 授权。
- **「只有 AI 能写」是产品规则，不是密码学保证。** 控制台没有任何新建或编辑记忆的 API；写入只能经过 MCP 工具，并受校验、敏感信息拦截与审计约束。但任何持有令牌的人（包括你自己）都可以直接调用 MCP 工具写入。
- **敏感信息拦截是尽力而为。** 基于模式匹配的过滤器能挡住常见的密钥、令牌与证件号，但不可能识别所有敏感内容。不要让 AI 保存秘密。
- **删除是真删除，但备份会保留一段时间。** 在控制台删除记忆或注销账号会立即从数据库移除对应行；D1 Time Travel 的时间点恢复数据会在最多 30 天后自然过期。
- 令牌只存 SHA-256 哈希；撤销立即生效（每个 MCP 请求都会回查 D1）。OAuth 授权在 KV 中由 `workers-oauth-provider` 管理；控制台撤销、重新授权或授权码重放后失效的授权，会在 D1 中同步标记为已撤销。
- 控制台：`__Host-` 会话 Cookie、CSRF 令牌 + Origin 校验、严格 CSP、`frame-ancestors 'none'`。

### 许可

[MIT](LICENSE)

---

## English

**One memory, shared by every AI.** MemGate is an open-source AI memory gateway: Claude, ChatGPT, Cursor, Claude Code, Codex and others read and write the same long-term memory over [MCP](https://modelcontextprotocol.io), and you view, search, export and delete it in a read-only console. The whole service is one Cloudflare Worker (D1 + KV) that you can deploy to your own account in minutes.

### Features

- **Remote MCP server** (Streamable HTTP, `/mcp`) supporting both the legacy `initialize` session handshake (2025-06-18 and earlier) and the stateless 2026-07-28 mode.
- **Five tools**: `memory_brief` (a compact snapshot for the start of a conversation), `memory_search`, `memory_read_topic`, `memory_upsert`, `memory_archive`.
- **Two ways in**: web AIs (Claude.ai, ChatGPT) use OAuth 2.1 (dynamic client registration + PKCE + consent page); local tools use an `mg_sk_` bearer token from the console, or the `memgate-cli` stdio bridge.
- **Chinese-aware full-text search**: SQLite FTS5 with the trigram tokenizer; queries under 3 characters use an escaped `LIKE`; natural-language questions fall back to CJK bigram scoring.
- **Secret filter**: API keys, tokens, private keys, card numbers, national ID numbers and the like are rejected before storage, with a hint telling the AI to redact.
- **Read-only console** (React + Vite, Chinese/English): browse, search and export (JSON, Markdown) memories, delete a memory, manage tokens and OAuth grants, read the append-only audit log, delete the account.
- **Audit**: every write, archive, deletion and token/grant change records the token and client name; database triggers keep the audit table append-only.
- **Tenant isolation**: every query binds `user_id` in the repository layer; tokens are stored as SHA-256 hashes only.
- **Rate limits and quotas** per token and per account, a daily write quota, storage and count ceilings, per IP (IPv6 by /64) for sign-in and client registration, and for console writes (see Quotas and capacity).

### Architecture

See the diagram in the Chinese section above (Mermaid). In short:

```
 Claude.ai / ChatGPT ──OAuth 2.1──┐
 Claude Code / Cursor ──Bearer────┼──▶  Worker /mcp ──▶ D1 (memories + FTS5, tokens, sessions, audit)
 Codex / stdio clients ─memgate-cli┘        │
                                            ├─ /authorize /token /register /.well-known/*  ──▶ KV (OAuth grants)
 You (browser) ──▶ console SPA ──▶ /api/*  ─┘   (no memory write endpoint)      GitHub OAuth for sign-in
```

```
apps/worker   Cloudflare Worker (Hono + @cloudflare/workers-oauth-provider), D1 migrations, vitest
apps/web      Console SPA (React + Vite + Tailwind), served as the Worker's static assets
packages/cli  memgate-cli: a local stdio MCP server that forwards to the remote /mcp
scripts       e2e.mjs (end-to-end test), seed-demo.mjs (demo data)
```

### Self-hosting

Requirements: Node.js ≥ 20, a Cloudflare account, `wrangler` signed in (`npx wrangler login`).

```bash
git clone https://github.com/x-half/memgate.git && cd memgate
npm install

# 1. Create D1 and KV, and put the returned ids into apps/worker/wrangler.jsonc
npx wrangler d1 create memgate
npx wrangler kv namespace create OAUTH_KV

# 2. Edit apps/worker/wrangler.jsonc:
#    d1_databases[0].database_id, kv_namespaces[0].id
#    vars.PUBLIC_URL = your public origin (e.g. https://memgate.<subdomain>.workers.dev, no trailing slash)
#    vars.REPO_URL (optional)

# 3. Run the migrations
cd apps/worker && npx wrangler d1 migrations apply memgate --remote && cd ../..

# 4. Create a GitHub OAuth App (Settings → Developer settings → OAuth Apps)
#    Homepage URL:               <PUBLIC_URL>
#    Authorization callback URL: <PUBLIC_URL>/auth/github/callback
#    then set the secrets:
cd apps/worker
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
cd ../..

# 5. Build the console and deploy
npm run deploy
```

Notes:

- **Never set `DEV_LOGIN` in production.** Even if set, dev login only works when `PUBLIC_URL` is localhost.
- A daily cron (`17 3 * * *` UTC) purges expired console sessions, MCP sessions, rate-limit counters, sign-in states and expired OAuth data, and prunes the audit log per the retention policy.
- Local development: `cp apps/worker/.dev.vars.example apps/worker/.dev.vars`, then `npm run dev` (http://localhost:8787; `/auth/dev` signs in without GitHub). Tests: `npm test`; end-to-end: `node scripts/e2e.mjs http://localhost:8787`.

### Fastest: one command (local AI tools)

```bash
npx -y memgate-cli setup
```

1. Opens your browser at `/cli/authorize`; you click Authorize (signing in with GitHub first if needed). The terminal receives an ordinary `mg_sk_` token named `CLI · <hostname>` through a loopback flow with PKCE and keeps it only in `~/.config/memgate/credentials.json` (mode 0600; `%APPDATA%\memgate` on Windows).
2. Finds Claude Code, Cursor, Codex, Claude Desktop, Windsurf and Gemini CLI on this computer and, after asking for each (`--yes` accepts all), adds a `memgate` server: the local bridge `npx -y memgate-cli`, which reads the stored credentials, so **no client config file contains the token**. Files are backed up before the first change, other settings are kept, and running it again changes nothing.
3. Restart the apps it lists.

Over SSH or without a browser it switches to a device code: the terminal shows an 8-character code to enter at `<PUBLIC_URL>/device` on any device (force it with `--device`). Other commands: `npx memgate-cli login` (sign in only), `whoami`, `logout` (revokes this computer's token on the server and deletes the credentials). `--oauth` gives Claude Code / Cursor / Codex the remote URL and lets them sign in with MemGate's OAuth themselves. For a self-hosted instance add `--url https://your-host`.

Agents that can run commands (Claude Code, Codex, …) handed the copy-to-AI prompt simply run `npx -y memgate-cli setup --yes`; all you do is click Authorize in the browser.

### One token for every AI

One `mg_sk_` token can be shared by Claude Code, Cursor, Codex and every other AI you use; each memory still records **which AI** wrote it. Create more tokens only if you want to revoke devices separately. The console's Tokens table lists the AIs that used each token.

**Writes require an identity.** Write tools (`memory_upsert`, `memory_archive`, and any future mutating tool) resolve who is writing and refuse otherwise, with an `isError` tool result that tells the AI how to fix it; reads work without one. Sources, in priority order:

1. `clientInfo.name` from this session's `initialize` handshake (bound to a valid `Mcp-Session-Id`);
2. `clientInfo.name` in the call's `params._meta` (`io.modelcontextprotocol/clientInfo` from the 2026-07-28 spec, or `clientInfo`);
3. the OAuth client's registered name (web AIs);
4. the `agent` argument (or `_meta.agent`): the AI's own product name, 1–40 characters, letters, digits, spaces and `. - _ ·` only.

Combination rule: client only → the client name; `agent` only → `agent`; both naming the same product (equal or one containing the other, ignoring case, spaces, `-`, `_`, `.`, `·`) → the `agent` spelling (`claude-code` + `Claude Code` → `Claude Code`); different → `client · agent` (`mcp-remote · Pickle`). Placeholders (`unknown`, `client`, `mcp`, `test`, `none`, `null`, blank, …) never count. Memories written before this rule keep their `unknown (token …)` source and show as “Unknown source” in the console.

**A prompt to copy to your AI.** The console (token-created dialog, Tokens page) and the landing page's Connect section have a one-click prompt: paste it into an agent that can run commands or edit its own config (Claude Code, Cursor, Codex, …) and it runs `npx -y memgate-cli setup --yes` (falling back to a token only if it cannot run commands), verifies with `memory_brief` and follows the rules; for chat AIs (Claude.ai, ChatGPT) a rules-only version goes in after adding the connector. A token-free guide is public at `<PUBLIC_URL>/agent.md` (plain text at `/agent.txt`), so the shortest prompt is “Read https://mem.halfxai.com/agent.md and set yourself up with MemGate; my token is mg_sk_…”. The same rules are in the MCP `initialize` result's `instructions`, so every connected AI receives them.

### Client configuration (by hand, with a token)

Replace `https://memgate.example.workers.dev` with your `PUBLIC_URL`; create `mg_sk_...` on the console's Tokens page (shown once).

**Claude Code**

```bash
claude mcp add --transport http memgate https://memgate.example.workers.dev/mcp \
  --header "Authorization: Bearer mg_sk_..."
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "memgate": {
      "url": "https://memgate.example.workers.dev/mcp",
      "headers": { "Authorization": "Bearer mg_sk_..." }
    }
  }
}
```

**Codex** (`~/.codex/config.toml`, remote MCP)

```toml
[mcp_servers.memgate]
url = "https://memgate.example.workers.dev/mcp"
http_headers = { Authorization = "Bearer mg_sk_..." }
```

**Claude.ai custom connector**: Settings → Connectors → Add custom connector, enter `https://memgate.example.workers.dev/mcp`, sign in to MemGate when prompted and press Allow on the consent page. The grant shows up on the console's Tokens page and can be revoked at any time.

**ChatGPT connector**: in ChatGPT's connector / developer-mode settings, create a connector with MCP server URL `https://memgate.example.workers.dev/mcp` and OAuth authentication, then sign in and approve the same way. (Menu names vary between ChatGPT versions.)

**memgate-cli** (any MCP client that speaks stdio)

```json
{
  "mcpServers": {
    "memgate": {
      "command": "npx",
      "args": ["-y", "memgate-cli"],
      "env": {
        "MEMGATE_TOKEN": "mg_sk_...",
        "MEMGATE_URL": "https://memgate.example.workers.dev/mcp"
      }
    }
  }
}
```

`npx memgate-cli --check` tests the connection. Until memgate-cli is published to npm, run `npm run build -w packages/cli` and use `"command": "node"` with `"args": ["/absolute/path/memgate/packages/cli/dist/index.js"]`.

### Quotas and capacity

So that one account cannot exhaust a shared free D1 database, the server enforces (`apps/worker/src/lib/limits.ts`):

| What | Limit |
|---|---|
| Memories stored (archived included) / active | 5,000 / 2,000 |
| Memory storage (title + content + tags) | 10 MB per account |
| Writes | 60/min per token, 120/min per account across tokens, 2,000/day per account |
| Reads | 600/min per token |
| Active tokens + web authorizations | 25 (revoked rows beyond 60 are pruned, oldest first) |
| MCP sessions | reused per token + client; at most 20 per token; `initialize` 30/min per token |
| Audit log | kept 180 days, at most 50,000 entries per account (oldest pruned daily) |

Per-minute limits use the Workers Rate Limiting binding (`ratelimits` in `wrangler.jsonc`: no D1 writes, approximate, counted per Cloudflare location). The daily write quota and the totals are counted exactly in D1.

**Capacity on the free plan.** D1 Free allows 100k rows written and 5M rows read per day. A read tool call costs about 0–1 row written; a write call about 5–8 (memory row, FTS index, audit row, usage counters, daily quota). The whole deployment therefore handles roughly 12–20k write calls a day, and far more reads. Past that, D1 refuses writes until the daily reset; move to the Workers Paid plan when you have more users.

### Backups

```bash
node scripts/backup.mjs --out backups/$(date +%F)
```

This writes `memgate.sqlite3.sql` (a full `wrangler d1 export --compatibility sqlite3_cli_only` dump including the FTS5 virtual table; restores into a local SQLite ≥ 3.50 file, D1 cannot import it), `json/<table>.json` (every row of each base table) and `restore.sql` (D1-compatible INSERTs). To restore into a fresh D1 database: `npx wrangler d1 migrations apply <db> --remote`, then `npx wrangler d1 execute <db> --remote --file backups/…/restore.sql`; triggers rebuild the full-text index and usage counters as rows go in. OAuth grants live in KV and are not backed up; web AIs simply authorize again. Backups contain plaintext memories: store them like the database itself.

D1 Time Travel (restore to any point in the last 30 days) is a second safety net on top of this.

### When GitHub sign-in is not configured

Console sign-in needs a GitHub OAuth App (`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`). Without it the site says plainly that sign-in is not open, and the landing page points to this self-hosting guide; `/mcp` and the OAuth metadata keep working, but nobody can create tokens or approve authorizations. Setting the two secrets enables GitHub sign-in immediately, with no code change.

### Security model (the honest version)

- **Plaintext storage.** Memories are stored in plaintext in D1 so they can be full-text searched. There is no end-to-end encryption.
- **The operator can read them.** Whoever runs the deployment (and anyone with access to that Cloudflare account) can technically read every user's memories. If that matters to you, self-host.
- **Client names are self-reported.** The "from Claude Code" labels in the audit log and on memories come from MCP `clientInfo`, the name an OAuth client registered, or the `agent` argument the AI passes. MemGate cannot verify them. What *is* traceable is the **token**: every write is bound to a specific token or OAuth grant.
- **"Only AI writes" is a product rule, not a cryptographic guarantee.** The console has no API that creates or edits memories; writes only go through the MCP tools, with validation, the secret filter and auditing. But anyone holding a token (including you) can call those tools directly.
- **The secret filter is best effort.** Pattern matching catches common keys, tokens and ID numbers, but cannot recognise every sensitive thing. Don't ask an AI to store secrets.
- **Deletion is real, backups age out.** Deleting a memory or your account removes the rows immediately; D1 Time Travel restore points that still contain them expire within 30 days.
- Tokens are stored as SHA-256 hashes; revocation is immediate (every MCP request re-checks D1). OAuth grants live in KV, managed by `workers-oauth-provider`; grants that end through console revocation, re-authorization or authorization-code replay are reconciled to revoked in D1, and a revoked row can never mint tokens again.
- Console: `__Host-` session cookie, CSRF token plus Origin check, strict CSP, `frame-ancestors 'none'`.

### License

[MIT](LICENSE)
