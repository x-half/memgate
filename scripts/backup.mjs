#!/usr/bin/env node
/**
 * MemGate backup. Run from the repository root with wrangler signed in:
 *
 *   node scripts/backup.mjs [--db memgate] [--out backups/<timestamp>] [--local]
 *
 * Writes three things into the output directory:
 *   memgate.sqlite3.sql  full dump (schema + data, FTS5 virtual table included) made by
 *                        `wrangler d1 export --compatibility sqlite3_cli_only`. Restores into a
 *                        plain SQLite file (`sqlite3 memgate.db < memgate.sqlite3.sql`); D1 itself
 *                        cannot import it because of the virtual table. Remote only.
 *   json/<table>.json    every row of each base table, paged by rowid.
 *   restore.sql          D1-compatible INSERTs for the base tables. Restore into a fresh D1
 *                        database after applying the migrations:
 *                          npx wrangler d1 migrations apply <db> --remote
 *                          npx wrangler d1 execute <db> --remote --file <out>/restore.sql
 *                        Triggers rebuild the FTS index and usage counters as rows go in; the
 *                        file ends with an explicit FTS 'rebuild' as well.
 *
 * OAuth grants live in KV and are not backed up: after a restore, web AIs simply authorize again.
 * The dump contains plaintext memories and token hashes: store it like the database itself.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const DB = opt('db', 'memgate');
const LOCAL = args.includes('--local');
const OUT = resolve(opt('out', join('backups', new Date().toISOString().replace(/[:.]/g, '-'))));
const WORKER_DIR = resolve('apps/worker');
const where = LOCAL ? '--local' : '--remote';

// Insert order respects foreign keys. user_usage is rebuilt by triggers; rate_limits,
// login_states and mcp_sessions are transient and not worth restoring.
const TABLES = [
  { name: 'users', key: 'rowid' },
  { name: 'agent_tokens', key: 'rowid' },
  { name: 'sessions', key: 'rowid' },
  { name: 'memories', key: 'seq' },
  { name: 'audit_logs', key: 'rowid' },
];
const PAGE = 500;

function wrangler(...a) {
  return execFileSync('npx', ['wrangler', ...a], { cwd: WORKER_DIR, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
}

function query(sql) {
  const out = wrangler('d1', 'execute', DB, where, '--json', '--command', sql);
  const parsed = JSON.parse(out.slice(out.indexOf('[')));
  return parsed[0].results;
}

const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

mkdirSync(join(OUT, 'json'), { recursive: true });

if (!LOCAL) {
  console.error(`→ full dump (sqlite3_cli_only) of ${DB}`);
  wrangler('d1', 'export', DB, '--remote', '--compatibility', 'sqlite3_cli_only', '--output', join(OUT, 'memgate.sqlite3.sql'), '-y');
}

const restore = ['-- MemGate base-table restore. Apply the migrations to an empty database first.', 'PRAGMA defer_foreign_keys = true;'];
for (const { name, key } of TABLES) {
  const rows = [];
  let last = -1;
  for (;;) {
    const page = query(`SELECT ${key} AS _k, * FROM ${name} WHERE ${key} > ${last} ORDER BY ${key} LIMIT ${PAGE}`);
    for (const r of page) {
      last = r._k;
      delete r._k;
      rows.push(r);
    }
    if (page.length < PAGE) break;
  }
  writeFileSync(join(OUT, 'json', `${name}.json`), JSON.stringify(rows, null, 1));
  for (const r of rows) {
    const cols = Object.keys(r);
    restore.push(`INSERT INTO ${name} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(r[c])).join(', ')});`);
  }
  console.error(`→ ${name}: ${rows.length} rows`);
}
restore.push(`INSERT INTO memories_fts(memories_fts) VALUES ('rebuild');`);
writeFileSync(join(OUT, 'restore.sql'), restore.join('\n') + '\n');
console.error(`✓ backup written to ${OUT}`);
