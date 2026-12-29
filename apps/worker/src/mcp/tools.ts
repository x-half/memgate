import type { z } from 'zod';
import { scanSensitive, sensitiveMessage } from '../lib/filter';
import { LIMITS } from '../lib/limits';
import { excerpt } from '../lib/search';
import { archiveInput, briefInput, formatZodError, readTopicInput, searchInput, upsertInput } from '../lib/validation';
import { MemoryRepo, RepoError, type Actor, type Memory } from '../repo';

/** Usage rules sent to every connected AI in the initialize result (`instructions`). */
export const serverInstructions = (publicUrl: string) => [
  "MemGate is the user's long-term memory, shared by every AI they use (Claude, ChatGPT, Cursor, Claude Code, Codex, …). Rules:",
  '1. Call memory_brief once at the start of each conversation.',
  "2. Before answering anything that may depend on the user's preferences, projects, history or people, call memory_search.",
  '3. Save only durable, reusable facts with memory_upsert (topic slug + short title + content). Search first: the same topic + title updates instead of duplicating.',
  '4. Always pass agent: "<your product name>" (e.g. "Claude", "ChatGPT", "Cursor", "Claude Code") to memory_upsert and memory_archive; writes from an unidentified AI are refused.',
  '5. Archive outdated or wrong facts with memory_archive and a short reason.',
  '6. Never store secrets, passwords, keys, tokens or ID/card numbers (they are rejected).',
  '7. When you save something, tell the user in one short sentence. The user can see everything in their MemGate console.',
  `Full guide: ${publicUrl}/agent.md`,
].join('\n');

/** Accepted by every tool; required in practice for writes (see the identity rule in identity.ts). */
const agentProp = {
  type: 'string',
  minLength: 1,
  maxLength: 40,
  description:
    'Your own product name, e.g. "Claude", "ChatGPT", "Cursor", "Claude Code", "Codex". Always pass it on memory_upsert and memory_archive: ' +
    'it is recorded as the source of the memory, and a write is refused when neither this nor your client\'s clientInfo identifies you. ' +
    'If your client already sent clientInfo, it is combined with this ("client · agent") unless they name the same product. Letters, digits, spaces and . - _ · only.',
} as const;

const topicProp = {
  type: 'string',
  pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
  maxLength: LIMITS.topicMax,
  description: 'Topic slug: lowercase letters, digits and single hyphens, e.g. "work-prefs", "project-memgate", "family".',
};

export const TOOLS = [
  {
    name: 'memory_brief',
    title: 'Memory brief',
    description:
      "Get a compact snapshot (≤ ~500 characters) of the user's long-term memory: active topics with item counts, and the 5 most recently updated memories. " +
      'Call this once at the start of every conversation or coding session, before your first answer, so you know what is already remembered. No arguments needed.',
    inputSchema: { type: 'object', properties: { agent: { ...agentProp, description: 'Optional for reads: your product name.' } }, additionalProperties: false },
    annotations: { title: 'Memory brief', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'memory_search',
    title: 'Search memory',
    description:
      "Search the user's long-term memory, which is shared across all of their AI tools. " +
      'Call this BEFORE answering whenever the answer may depend on the user\'s preferences, past decisions, projects, people or context, ' +
      'and before saving a new memory (so you update instead of duplicating). ' +
      'Works for Chinese, English and mixed text; pass 1–4 short keywords (e.g. "咖啡 偏好", "deploy staging") rather than a full sentence. ' +
      'Returns each match\'s id, topic, title, a short excerpt, which agent wrote it, and when.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: LIMITS.queryMax, description: 'Keywords to look for.' },
        topic: { ...topicProp, description: 'Optional: only search within this topic.' },
        limit: { type: 'integer', minimum: 1, maximum: LIMITS.searchMax, default: LIMITS.searchDefault, description: 'Maximum results (default 5, max 20).' },
        agent: { ...agentProp, description: 'Optional for reads: your product name.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { title: 'Search memory', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'memory_read_topic',
    title: 'Read a topic',
    description:
      'Read every active memory in one topic in full, newest first (up to 50). ' +
      'Use it when memory_brief or memory_search points to a relevant topic and you need the complete details, e.g. before working on that project.',
    inputSchema: {
      type: 'object',
      properties: { topic: topicProp, agent: { ...agentProp, description: 'Optional for reads: your product name.' } },
      required: ['topic'],
      additionalProperties: false,
    },
    annotations: { title: 'Read a topic', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'memory_upsert',
    title: 'Save memory',
    description:
      'Save a durable fact about the user to their shared long-term memory, or update an existing one. ' +
      'Store only what will still matter in future conversations: stable preferences, decisions and their reasons, ongoing projects and their conventions, important people and context, or something the user explicitly asks you to remember. ' +
      'Do NOT store secrets, passwords, API keys, tokens, ID or card numbers (they are rejected), one-off task details, small talk, or anything the user asked you not to keep. ' +
      'To change a memory, pass its id from memory_search or memory_read_topic. Without id, an active memory with the same topic and title is updated; otherwise a new one is created. ' +
      'An update replaces that memory\'s previous title, content and tags (the write is recorded in the user\'s audit log). ' +
      'Keep one subject per memory; write content as clear, self-contained statements another AI can understand later, in the user\'s language. ' +
      'Always pass agent with your product name (e.g. "Claude"); it is recorded as the memory\'s source. Afterwards tell the user briefly what you saved.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', pattern: '^mem_[0-9A-Za-z]{22}$', description: 'Optional: id of the memory to update. It must already exist in this account.' },
        topic: topicProp,
        title: { type: 'string', minLength: 1, maxLength: LIMITS.titleMax, description: `Short single-line title (≤ ${LIMITS.titleMax} characters).` },
        content: { type: 'string', minLength: 1, maxLength: LIMITS.contentMax, description: `The fact(s) to remember (≤ ${LIMITS.contentMax} characters).` },
        tags: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: LIMITS.tagMax },
          maxItems: LIMITS.tagsMax,
          description: `Optional keywords (≤ ${LIMITS.tagsMax} tags, each ≤ ${LIMITS.tagMax} characters).`,
        },
        session_id: { type: 'string', maxLength: LIMITS.sessionIdMax, description: 'Optional identifier of the current conversation or session.' },
        agent: agentProp,
      },
      required: ['topic', 'title', 'content'],
      additionalProperties: false,
    },
    annotations: { title: 'Save memory', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'memory_archive',
    title: 'Archive memory',
    description:
      'Archive a memory that is outdated, wrong or superseded (for example the user changed a preference or a project ended). ' +
      'Archived memories no longer appear in brief, search or topic reads, but stay visible to the user in their console. ' +
      'To correct a memory prefer memory_upsert with its id; archive when it should no longer apply at all. Pass agent with your product name.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', pattern: '^mem_[0-9A-Za-z]{22}$', description: 'Id of the memory to archive.' },
        reason: { type: 'string', maxLength: LIMITS.reasonMax, description: 'Optional short reason, e.g. "user switched to pnpm".' },
        agent: agentProp,
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { title: 'Archive memory', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];
export const WRITE_TOOLS = new Set<string>(['memory_upsert', 'memory_archive']);
export const isToolName = (n: string): n is ToolName => TOOLS.some((t) => t.name === n);

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

const ok = (text: string, structured?: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text }],
  ...(structured ? { structuredContent: structured } : {}),
});
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

export const fmtDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtTime = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const clip = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join('') + '…' : s);

function parse<T extends z.ZodType>(schema: T, args: unknown): { ok: true; data: z.infer<T> } | { ok: false; error: ToolResult } {
  const r = schema.safeParse(args ?? {});
  if (r.success) return { ok: true, data: r.data };
  return { ok: false, error: fail(`Invalid arguments: ${formatZodError(r.error)}`) };
}

const publicMemory = (m: Memory) => ({
  id: m.id,
  topic: m.topic,
  title: m.title,
  content: m.content,
  tags: m.tags,
  source_agent: m.source_agent,
  status: m.status,
  created_at: new Date(m.created_at).toISOString(),
  updated_at: new Date(m.updated_at).toISOString(),
});

export async function callTool(name: ToolName, args: unknown, repo: MemoryRepo, actor: Actor): Promise<ToolResult> {
  try {
    switch (name) {
      case 'memory_brief':
        return await brief(args, repo);
      case 'memory_search':
        return await search(args, repo);
      case 'memory_read_topic':
        return await readTopic(args, repo);
      case 'memory_upsert':
        return await upsert(args, repo, actor);
      case 'memory_archive':
        return await archive(args, repo, actor);
    }
  } catch (e) {
    if (e instanceof RepoError) return fail(e.message);
    console.error('tool error', name, e);
    return fail('MemGate hit an internal error while running this tool. Please try again shortly.');
  }
}

async function brief(args: unknown, repo: MemoryRepo): Promise<ToolResult> {
  const p = parse(briefInput, args);
  if (!p.ok) return p.error;
  const [topics, recent] = await Promise.all([repo.topics(), repo.recent(5)]);
  const total = topics.reduce((n, t) => n + t.count, 0);
  if (!total) {
    return ok(
      'Memory is empty: nothing has been saved for this user yet. When you learn a durable preference, decision or project fact, save it with memory_upsert.',
      { total: 0, topics: [], recent: [] },
    );
  }
  // Keep the brief within ~500 characters: progressively show fewer topics and shorter titles.
  const build = (nTopics: number, titleLen: number) => {
    const shown = topics.slice(0, nTopics);
    return [
      `${total} active memor${total === 1 ? 'y' : 'ies'} in ${topics.length} topic${topics.length === 1 ? '' : 's'}.`,
      'Topics: ' + shown.map((t) => `${clip(t.topic, 24)} (${t.count})`).join(', ') + (topics.length > shown.length ? `, +${topics.length - shown.length} more` : ''),
      'Recent:',
      ...recent.map((m) => `- [${clip(m.topic, 20)}] ${clip(m.title, titleLen)} (${fmtDate(m.updated_at)})`),
      'Use memory_search or memory_read_topic for details.',
    ];
  };
  let lines = build(8, 48);
  for (const [n, len] of [[6, 36], [5, 28], [4, 22], [3, 16]] as const) {
    if (lines.join('\n').length <= 500) break;
    lines = build(n, len);
  }
  return ok(lines.join('\n'), {
    total,
    // Same budget as the text: clients that hand structured content to the model must not get every topic.
    topic_count: topics.length,
    topics: topics.slice(0, 8).map((t) => ({ topic: t.topic, count: t.count })),
    recent: recent.map((m) => ({ id: m.id, topic: m.topic, title: m.title, updated_at: new Date(m.updated_at).toISOString() })),
  });
}

async function search(args: unknown, repo: MemoryRepo): Promise<ToolResult> {
  const p = parse(searchInput, args);
  if (!p.ok) return p.error;
  const { memories, terms } = await repo.search(p.data.query, { topic: p.data.topic, limit: p.data.limit });
  if (!memories.length) {
    return ok(
      `No memories match "${p.data.query}"${p.data.topic ? ` in topic ${p.data.topic}` : ''}. Try other or fewer keywords, or call memory_brief to see the available topics.`,
      { results: [] },
    );
  }
  const text = [
    `${memories.length} result${memories.length === 1 ? '' : 's'} for "${p.data.query}":`,
    ...memories.map(
      (m, i) =>
        `\n${i + 1}. ${m.title}\n   id: ${m.id} · topic: ${m.topic} · via ${m.source_agent} · updated ${fmtDate(m.updated_at)}` +
        (m.tags.length ? ` · tags: ${m.tags.join(', ')}` : '') +
        `\n   ${excerpt(m.content, terms)}`,
    ),
  ].join('\n');
  return ok(text, {
    results: memories.map((m) => ({
      id: m.id,
      topic: m.topic,
      title: m.title,
      excerpt: excerpt(m.content, terms),
      tags: m.tags,
      source_agent: m.source_agent,
      updated_at: new Date(m.updated_at).toISOString(),
    })),
  });
}

async function readTopic(args: unknown, repo: MemoryRepo): Promise<ToolResult> {
  const p = parse(readTopicInput, args);
  if (!p.ok) return p.error;
  const { memories, total } = await repo.readTopic(p.data.topic);
  if (!memories.length) {
    return ok(`Topic "${p.data.topic}" has no active memories. Call memory_brief to see the available topics.`, { topic: p.data.topic, total: 0, memories: [] });
  }
  const text = [
    `Topic "${p.data.topic}": ${total} active memor${total === 1 ? 'y' : 'ies'}${total > memories.length ? ` (showing the ${memories.length} most recent)` : ''}.`,
    ...memories.map(
      (m) =>
        `\n## ${m.title}\nid: ${m.id} · via ${m.source_agent} · updated ${fmtTime(m.updated_at)}${m.tags.length ? ` · tags: ${m.tags.join(', ')}` : ''}\n${m.content}`,
    ),
  ].join('\n');
  return ok(text, { topic: p.data.topic, total, memories: memories.map(publicMemory) });
}

async function upsert(args: unknown, repo: MemoryRepo, actor: Actor): Promise<ToolResult> {
  const p = parse(upsertInput, args);
  if (!p.ok) return p.error;
  const hits = scanSensitive(p.data.topic, p.data.title, p.data.content, ...p.data.tags, p.data.session_id);
  if (hits.length) return fail(sensitiveMessage(hits));
  const { memory, op, reactivated } = await repo.upsert(p.data, actor);
  const verb = op === 'create' ? 'Saved new memory' : reactivated ? 'Updated and restored archived memory' : 'Updated memory';
  return ok(`${verb} ${memory.id} in topic "${memory.topic}": ${memory.title}`, { id: memory.id, op, topic: memory.topic, title: memory.title });
}

async function archive(args: unknown, repo: MemoryRepo, actor: Actor): Promise<ToolResult> {
  const p = parse(archiveInput, args);
  if (!p.ok) return p.error;
  const hits = scanSensitive(p.data.reason);
  if (hits.length) return fail(sensitiveMessage(hits));
  const m = await repo.archive(p.data.id, p.data.reason, actor);
  return ok(`Archived memory ${m.id} ("${m.title}"). It no longer appears in brief, search or topic reads.`, { id: m.id, status: m.status });
}
