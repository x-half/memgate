import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { shouldRetry } from '../src/bridge';

describe('retry policy (review L10)', () => {
  it('retries network failures, closed connections and expired sessions', () => {
    expect(shouldRetry(new TypeError('fetch failed'))).toBe(true);
    expect(shouldRetry(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(true);
    expect(shouldRetry(new McpError(ErrorCode.ConnectionClosed, 'closed'))).toBe(true);
    expect(shouldRetry(new McpError(ErrorCode.RequestTimeout, 'timeout'))).toBe(true);
    expect(shouldRetry(new StreamableHTTPError(404, 'Session not found'))).toBe(true);
  });
  it('does not repeat rate-limited, invalid or unauthorized calls', () => {
    expect(shouldRetry(new StreamableHTTPError(429, 'Error POSTing to endpoint (HTTP 429): rate limited'))).toBe(false);
    expect(shouldRetry(new StreamableHTTPError(400, 'bad request'))).toBe(false);
    expect(shouldRetry(new StreamableHTTPError(401, 'unauthorized'))).toBe(false);
    expect(shouldRetry(new McpError(ErrorCode.InvalidParams, 'bad'))).toBe(false);
    expect(shouldRetry(new McpError(-32029, 'Rate limit exceeded'))).toBe(false);
    expect(shouldRetry(new Error('something else'))).toBe(false);
  });
});

describe('package contents (review M6)', () => {
  it('ships dist, README.md and LICENSE', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' });
    // npm ≤ 11 prints an array of packs; newer npm may print a single object or one keyed by name.
    type Pack = { files: { path: string }[] };
    const parsed = JSON.parse(out) as Pack[] | Pack | Record<string, Pack>;
    const pack: Pack = Array.isArray(parsed) ? parsed[0]! : 'files' in parsed ? (parsed as Pack) : Object.values(parsed as Record<string, Pack>)[0]!;
    const files = pack.files.map((f) => f.path);
    expect(files).toEqual(expect.arrayContaining(['README.md', 'LICENSE', 'package.json', 'dist/index.js', 'dist/bridge.js', 'dist/config.js', 'dist/login.js', 'dist/setup.js', 'dist/credentials.js', 'dist/commands.js']));
    expect(files.some((f) => f.startsWith('src/') || f.startsWith('test/'))).toBe(false);
  });
});
