# memgate-cli

Connect the AI tools on your computer to your [MemGate](https://github.com/x-half/memgate) shared memory with one command, and run the local stdio MCP bridge they use.

一条命令，把本机的 AI 工具接到你的 MemGate 共享记忆；同时也是它们使用的本地 stdio MCP 桥接。

## Quick start · 快速开始

```bash
npx -y memgate-cli setup
```

- Opens your browser; you click **Authorize / 授权** (sign in with GitHub first if needed).
- Finds Claude Code, Cursor, Codex, Claude Desktop, Windsurf and Gemini CLI and asks before adding MemGate to each (`--yes` accepts all).
- The token is kept in `~/.config/memgate/credentials.json` (mode 0600; `%APPDATA%\memgate` on Windows). **No client config file contains it**: clients run `npx -y memgate-cli`, which reads the stored sign-in.
- Over SSH or without a browser it shows an 8-character code to enter at `https://mem.halfxai.com/device` on any device.

## Commands · 命令

| Command | What it does |
| --- | --- |
| `npx -y memgate-cli setup [--yes] [--oauth]` | Sign in if needed, then configure every detected AI tool. `--oauth`: Claude Code / Cursor / Codex get the remote URL and sign in with MemGate's OAuth themselves. |
| `npx memgate-cli login [--device] [--no-browser]` | Sign in only. Browser + loopback with PKCE by default; `--device` for the device-code flow (automatic over SSH, in CI, or on Linux without a display). |
| `npx memgate-cli whoami` (`status`) | Account, token name and memory counts. |
| `npx memgate-cli logout` | Revoke this computer's token on the server and delete the local credentials. |
| `npx -y memgate-cli` | The stdio MCP bridge (what AI tools start). Uses `MEMGATE_TOKEN` if set, otherwise the stored sign-in. When nobody has signed in, its tools answer with a message telling the user to run `npx memgate-cli login`; a later sign-in is picked up without restarting the AI app. |

Self-hosted instance: add `--url https://your-memgate-host` (or set `MEMGATE_URL`).

## What `setup` writes · 写入内容

- **Claude Code**: `claude mcp add --scope user memgate -- npx -y memgate-cli`
- **Cursor** `~/.cursor/mcp.json`, **Claude Desktop** `claude_desktop_config.json`, **Windsurf** `~/.codeium/windsurf/mcp_config.json`, **Gemini CLI** `~/.gemini/settings.json`: `"memgate": { "command": "npx", "args": ["-y", "memgate-cli"] }` merged into `mcpServers` (on Windows `cmd /c npx …`)
- **Codex** `~/.codex/config.toml`: a `[mcp_servers.memgate]` table with `command`, `args` and `startup_timeout_sec = 30`

Each file is backed up (`*.memgate-backup-<time>`) before the first change; unrelated settings are never touched; a file that is not valid JSON is left alone; running `setup` again changes nothing.

## Using a token instead · 使用令牌

Tokens from the console's **Access tokens** page still work: set `MEMGATE_TOKEN` (and `MEMGATE_URL` for a self-hosted server) in the client's config, or pass `--token` (environment preferred: arguments are visible to other local processes). `--check` tests the connection and exits.

- Only `https://` URLs are accepted, except `http://localhost` for development.
- The bridge logs to stderr; stdout carries only MCP messages.
- A failed call is retried once only for network errors and expired sessions, never for rate limits or authorization errors.

## License

MIT
