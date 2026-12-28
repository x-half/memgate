#!/usr/bin/env node
/**
 * Seeds realistic demo memories through the real paths: console API (tokens) → MCP tools/call.
 * Local (wrangler dev with DEV_LOGIN=1): signs in with dev login.
 * Any other host: pass MG_COOKIE="<cookie-name>=<value>" of a console session of a throwaway account.
 * Usage: node scripts/seed-demo.mjs [baseUrl=http://localhost:8787] [login=demo]
 */
const BASE = process.argv[2] ?? 'http://localhost:8787';
const LOGIN = process.argv[3] ?? 'demo';
let cookie = process.env.MG_COOKIE;
if (!cookie) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    console.error('Without MG_COOKIE, seed-demo only runs against a local dev server');
    process.exit(1);
  }
  const res = await fetch(`${BASE}/auth/dev?login=${LOGIN}`, { redirect: 'manual' });
  if (res.status !== 302) throw new Error(`dev login failed: ${res.status} (is DEV_LOGIN=1 set in .dev.vars?)`);
  cookie = res.headers.get('set-cookie').split(';')[0];
}
const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie } })).json();
const csrf = me.csrfToken;

async function token(name) {
  const r = await fetch(`${BASE}/api/tokens`, {
    method: 'POST',
    headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) throw new Error(`token: ${r.status}`);
  return (await r.json()).token;
}

async function session(tok, clientName) {
  const r = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: clientName, version: '1.0' } } }),
  });
  const sid = r.headers.get('mcp-session-id');
  let id = 1;
  return async (name, args) => {
    const rr = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tok}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': sid,
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: id++, method: 'tools/call', params: { name, arguments: args } }),
    });
    const j = await rr.json();
    if (j.error || j.result?.isError) throw new Error(JSON.stringify(j));
    return j.result.structuredContent;
  };
}

// One universal token shared by every AI; each memory still records which AI wrote it.
const shared = await token('通用令牌');
await token('备用 · 公司电脑');

const cursor = await session(shared, 'Cursor');
const claudeCode = await session(shared, 'Claude Code');
const codex = await session(shared, 'Codex');
// An agent without clientInfo names itself with the agent argument.
async function agentCall(tok, agent, name, args) {
  const rr = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, agent } } }),
  });
  const j = await rr.json();
  if (j.error || j.result?.isError) throw new Error(JSON.stringify(j));
  return j.result.structuredContent;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const memories = [
  [codex, { topic: 'profile', title: '基本信息与沟通偏好', content: '用户常用中文交流，技术术语保留英文。偏好先给结论、再给理由；回答尽量简洁，用列表而不是长段落。', tags: ['沟通', '偏好'] }],
  [cursor, { topic: 'coding-style', title: 'TypeScript 严格模式', content: '所有新项目开启 strict 与 noUncheckedIndexedAccess。避免 any；类型收窄优先于类型断言。导入使用相对路径，不配置 path alias。', tags: ['typescript'] }],
  [cursor, { topic: 'coding-style', title: '包管理与 Monorepo', content: '使用 npm workspaces 管理 monorepo（apps/*、packages/*）。锁文件提交到仓库；CI 中使用 npm ci。', tags: ['npm', 'monorepo'] }],
  [claudeCode, { topic: 'project-memgate', title: 'MemGate 架构决定', content: '单个 Cloudflare Worker 同时提供 /mcp、OAuth 2.1、控制台 API 与静态资源；数据存 D1，OAuth 状态存 KV。控制台只读，写入只走 MCP。', tags: ['cloudflare', 'architecture'] }],
  [claudeCode, { topic: 'project-memgate', title: '中文检索方案', content: 'FTS5 使用 trigram 分词；少于 3 个字的查询走 LIKE（转义 % 和 _）。自然语言问题再用二元组打分兜底。', tags: ['fts5', 'search'] }],
  [codex, { topic: 'project-memgate', title: '发布前检查清单', content: '1. vitest 全部通过\n2. wrangler dev 本地端到端（MCP SDK + CLI + OAuth）\n3. 1440 与 390 两种宽度截图检查\n4. 生产环境 DEV_LOGIN 必须未设置', tags: ['release'] }],
  [cursor, { topic: 'work-prefs', title: 'Git 提交规范', content: 'Commit message 使用英文祈使句，首行不超过 72 字符；一个提交只做一件事。PR 描述写清楚动机与测试方法。', tags: ['git'] }],
  [claudeCode, { topic: 'work-prefs', title: 'Code review 关注点', content: 'Review 时优先看：权限与租户隔离、输入校验、错误处理、可观测性。风格问题交给 formatter，不在 review 里讨论。', tags: ['review'] }],
  [codex, { topic: 'food', title: '咖啡偏好', content: '早上一杯手冲（浅烘埃塞俄比亚），下午只喝燕麦拿铁，不加糖。晚上 6 点后不喝咖啡。', tags: ['咖啡', '饮食'] }],
  [codex, { topic: 'food', title: '饮食限制', content: '不吃香菜；对花生轻微过敏，点餐时需要避开花生酱与花生油。', tags: ['过敏'] }],
  [cursor, { topic: 'learning', title: '正在学习 Rust', content: 'Working through "Rust for Rustaceans". Prefers explanations that compare ownership rules with TypeScript/JS mental models, with small runnable examples.', tags: ['rust', 'learning'] }],
  [claudeCode, { topic: 'travel', title: '出行习惯', content: '国内出行优先高铁二等座靠窗；酒店偏好安静、离地铁站近。行程表用 24 小时制和北京时间。', tags: ['出行'] }],
  [codex, { topic: 'writing', title: '写作风格', content: 'Blog 文章：短句、少形容词，每节以一个具体例子开头。中英文之间加空格，标点使用全角。', tags: ['写作'] }],
];

const ids = [];
for (const [fn, m] of memories) {
  const r = await fn('memory_upsert', m);
  ids.push(r.id);
  await sleep(40);
}
// A superseded preference, archived by an agent.
const old = await cursor('memory_upsert', { topic: 'coding-style', title: '包管理器（旧）', content: '使用 yarn v1 管理依赖。', tags: ['yarn'] });
await cursor('memory_archive', { id: old.id, reason: '已改用 npm workspaces' });
// An update to an existing memory.
await claudeCode('memory_upsert', { id: ids[4], topic: 'project-memgate', title: '中文检索方案', content: 'FTS5 使用 trigram 分词；少于 3 个字的查询走 LIKE（转义 % 和 _，D1 模式最长 50 字节）。自然语言问题再用 CJK 二元组打分兜底。', tags: ['fts5', 'search'] });

await agentCall(shared, 'Pickle', 'memory_upsert', { topic: 'work-prefs', title: '日报格式', content: '每天 18:00 前用三行写日报：今天完成、明天计划、需要的帮助。', tags: ['日报'] });

console.log(JSON.stringify({ ok: true, login: LOGIN, memories: memories.length + 2 }));
