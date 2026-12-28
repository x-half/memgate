#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createBridge, connectRemote } from './bridge.js';
import { HELP, parseArgs, VERSION } from './config.js';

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
  const config = parsed.config;

  if (config.check) {
    const client = await connectRemote(config, { name: 'memgate-cli', version: VERSION });
    const tools = await client.listTools();
    const brief = await client.callTool({ name: 'memory_brief', arguments: {} });
    const text = (brief.content as { type: string; text?: string }[]).map((c) => c.text ?? '').join('\n');
    console.error(`[memgate-cli] connected to ${config.url} · ${tools.tools.length} tools\n\n${text}`);
    await client.close();
    return;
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
  console.error(`[memgate-cli] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
