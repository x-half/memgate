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
- **限流**：按令牌的读写频率、按 IP 的登录与客户端注册、控制台写操作。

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
- 每日定时任务（`17 3 * * *` UTC）清理过期会话、MCP 会话、限流计数与过期的 OAuth 数据。
- 本地开发：`cp apps/worker/.dev.vars.example apps/worker/.dev.vars`，然后 `npm run dev`（http://localhost:8787，`/auth/dev` 可免 GitHub 登录）。测试：`npm test`；端到端：`node scripts/e2e.mjs http://localhost:8787`。

### 客户端配置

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

**Codex**（`~/.codex/config.toml`，经 memgate-cli）

```toml
[mcp_servers.memgate]
command = "npx"
args = ["-y", "memgate-cli"]
env = { MEMGATE_TOKEN = "mg_sk_...", MEMGATE_URL = "https://memgate.example.workers.dev/mcp" }
```

**Claude.ai 自定义连接器**：Settings → Connectors → Add custom connector，填入 `https://memgate.example.workers.dev/mcp`，按提示登录 MemGate 并在同意页点「允许访问」。授权会出现在控制台「访问令牌」列表中，可随时吊销。

**ChatGPT 连接器**：在 ChatGPT 的连接器 / 开发者模式设置中新建连接器，MCP 服务器地址填 `https://memgate.example.workers.dev/mcp`，认证方式选 OAuth，随后同样完成登录与授权。（具体菜单名称随 ChatGPT 版本变化。）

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

### 安全模型（坦诚说明）

- **明文存储。** 记忆以明文存放在 D1 中，以便全文检索。没有端到端加密。
- **运营者可以读取。** 部署者（以及能访问该 Cloudflare 账号的人）在技术上可以读取所有用户的记忆。如果你在意这一点，请自托管。
- **客户端名称是自报的。** 审计日志与记忆上的「来自 Claude Code」等来源来自 MCP `clientInfo`（OAuth 客户端则来自其自行注册的名称），MemGate 无法验证。能够追溯的是**令牌**：每条写入都绑定到具体的令牌或 OAuth 授权。
- **「只有 AI 能写」是产品规则，不是密码学保证。** 控制台没有任何新建或编辑记忆的 API；写入只能经过 MCP 工具，并受校验、敏感信息拦截与审计约束。但任何持有令牌的人（包括你自己）都可以直接调用 MCP 工具写入。
- **敏感信息拦截是尽力而为。** 基于模式匹配的过滤器能挡住常见的密钥、令牌与证件号，但不可能识别所有敏感内容。不要让 AI 保存秘密。
- 令牌只存 SHA-256 哈希；吊销立即生效（每个 MCP 请求都会回查 D1）。OAuth 授权在 KV 中由 `workers-oauth-provider` 管理；控制台吊销、重新授权或授权码重放后失效的授权，会在 D1 中同步标记为已吊销。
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
- **Rate limits** per token (reads/writes), per IP (sign-in, client registration), and for console writes.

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
- A daily cron (`17 3 * * *` UTC) purges expired console sessions, MCP sessions, rate-limit counters and expired OAuth data.
- Local development: `cp apps/worker/.dev.vars.example apps/worker/.dev.vars`, then `npm run dev` (http://localhost:8787; `/auth/dev` signs in without GitHub). Tests: `npm test`; end-to-end: `node scripts/e2e.mjs http://localhost:8787`.

### Client configuration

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

**Codex** (`~/.codex/config.toml`, via memgate-cli)

```toml
[mcp_servers.memgate]
command = "npx"
args = ["-y", "memgate-cli"]
env = { MEMGATE_TOKEN = "mg_sk_...", MEMGATE_URL = "https://memgate.example.workers.dev/mcp" }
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

### Security model (the honest version)

- **Plaintext storage.** Memories are stored in plaintext in D1 so they can be full-text searched. There is no end-to-end encryption.
- **The operator can read them.** Whoever runs the deployment (and anyone with access to that Cloudflare account) can technically read every user's memories. If that matters to you, self-host.
- **Client names are self-reported.** The "from Claude Code" labels in the audit log and on memories come from MCP `clientInfo` (or, for OAuth clients, the name the client registered itself). MemGate cannot verify them. What *is* traceable is the **token**: every write is bound to a specific token or OAuth grant.
- **"Only AI writes" is a product rule, not a cryptographic guarantee.** The console has no API that creates or edits memories; writes only go through the MCP tools, with validation, the secret filter and auditing. But anyone holding a token (including you) can call those tools directly.
- **The secret filter is best effort.** Pattern matching catches common keys, tokens and ID numbers, but cannot recognise every sensitive thing. Don't ask an AI to store secrets.
- Tokens are stored as SHA-256 hashes; revocation is immediate (every MCP request re-checks D1). OAuth grants live in KV, managed by `workers-oauth-provider`; grants that end through console revocation, re-authorization or authorization-code replay are reconciled to revoked in D1, and a revoked row can never mint tokens again.
- Console: `__Host-` session cookie, CSRF token plus Origin check, strict CSP, `frame-ancestors 'none'`.

### License

[MIT](LICENSE)
