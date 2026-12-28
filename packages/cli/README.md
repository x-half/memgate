# memgate-cli

Local stdio MCP server that connects desktop AI tools (Claude Desktop, Codex, Cursor, any stdio MCP client) to your [MemGate](https://github.com/x-half/memgate) shared memory. It forwards the five MemGate tools (`memory_brief`, `memory_search`, `memory_read_topic`, `memory_upsert`, `memory_archive`) to your MemGate server's remote `/mcp` endpoint and passes your client's name along, so the console shows which AI wrote each memory.

本地 stdio MCP 服务器：把桌面端 AI 工具接到你的 MemGate 共享记忆。它把 MemGate 的五个工具转发到远程 `/mcp`，并带上客户端名称，控制台会显示每条记忆来自哪个 AI。

## Usage · 用法

Create a token on the **Access tokens** page of your MemGate console (it is shown once), then add:

```json
{
  "mcpServers": {
    "memgate": {
      "command": "npx",
      "args": ["-y", "memgate-cli"],
      "env": {
        "MEMGATE_TOKEN": "mg_sk_...",
        "MEMGATE_URL": "https://<your-memgate-host>/mcp"
      }
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.memgate]
command = "npx"
args = ["-y", "memgate-cli"]
env = { MEMGATE_TOKEN = "mg_sk_...", MEMGATE_URL = "https://<your-memgate-host>/mcp" }
```

Options: `--token <mg_sk_…>` and `--url <https://…/mcp>` override the environment (prefer the environment: command-line arguments are visible to other local processes). `--check` tests the connection and exits.

- Only `https://` URLs are accepted, except `http://localhost` for development.
- Logs go to stderr; stdout carries only MCP messages.
- A failed call is retried once only for network errors and expired sessions, never for rate limits or authorization errors.

## License

MIT
