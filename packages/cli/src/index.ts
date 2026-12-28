#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveAuth } from './auth.js';
import { createBridge, connectRemote, describe } from './bridge.js';
import { CommandError, defaultRuntime, login, logout, setup, whoami } from './commands.js';
import { HELP, parseArgs, VERSION } from './config.js';
import { detectLang, M } from './i18n.js';

async function main() {
  const parsed = parseArgs(process.argv.slice(2), process.env);
  if (parsed.kind === 'help') {
    process.stdout.write(HELP);
    return;
  }
  if (parsed.kind === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (parsed.kind === 'error') {
    console.error(`[memgate-cli] ${parsed.message}`);
    process.exit(2);
  }

  if (parsed.kind === 'command') {
    const rt = defaultRuntime();
    try {
      const fn = { login, logout, whoami, setup }[parsed.command];
      await fn(parsed.options, rt);
      // The loopback listener and fetch keep-alive sockets must not hold the process open.
      process.exit(0);
    } catch (e) {
      if (e instanceof CommandError) {
        console.error(e.message);
        process.exit(e.exitCode);
      }
      throw e;
    }
  }

  const config = parsed.config;
  const t = M[detectLang()];

  if (config.check) {
    const auth = resolveAuth(config);
    if (!auth) {
      console.error(`[memgate-cli] ${t.notLoggedIn}`);
      process.exit(2);
    }
    const client = await connectRemote(auth, { name: 'memgate-cli', version: VERSION });
    const tools = await client.listTools();
    const brief = await client.callTool({ name: 'memory_brief', arguments: {} });
    const text = (brief.content as { type: string; text?: string }[]).map((c) => c.text ?? '').join('\n');
    console.error(`[memgate-cli] connected to ${auth.url} · ${tools.tools.length} tools\n\n${text}`);
    await client.close();
    return;
  }

  // Bridge mode. A person running it by hand with no sign-in gets a pointer to `login`; an MCP
  // client (stdin is a pipe) gets the bridge anyway, whose tools answer with the same advice until
  // the user signs in (the stored sign-in is re-read on every reconnect).
  if (!resolveAuth(config) && process.stdin.isTTY) {
    console.error(t.notLoggedIn);
    process.exit(2);
  }
  if (config.tokenFromArgv) {
    console.error('[memgate-cli] note: prefer the MEMGATE_TOKEN environment variable over --token (arguments are visible to other local processes).');
  }
  const bridge = createBridge(config);
  await bridge.start(new StdioServerTransport());
  const shutdown = async () => {
    await bridge.close().catch(() => {});
    process.exit(0);
  };
  process.stdin.on('close', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error(`[memgate-cli] ${e instanceof Error ? describe(e) : String(e)}`);
  process.exit(1);
});
