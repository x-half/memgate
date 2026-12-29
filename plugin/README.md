# MemGate plugin package (ChatGPT / Codex plugin directory)

Agent Plugins format: `plugin.json` (OpenAI listing, review and publication metadata under
`extensions.com.openai`), `mcp.json` (remote MCP server `https://mem.halfxai.com/mcp`, OAuth with
dynamic client registration), `skills/get-started/SKILL.md` (onboarding skill) and `assets/` (icons).

Build the upload ZIP from this directory:

```sh
cd plugin && zip -X -r memgate-plugin-1.0.0.zip plugin.json mcp.json assets skills
```

The review test cases match the sample data of the reviewer demo account (see
`apps/worker/src/auth/review.ts`). Reviewer credentials are never part of the package: they are
entered in the OpenAI dashboard (Review details).

Self-hosters: replace `https://mem.halfxai.com` in both JSON files with your own `PUBLIC_URL`.
