import type { Memory } from '../repo';

const iso = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

/** Markdown export grouped by topic. Content is written verbatim inside the section. */
export function toMarkdown(memories: Memory[], account: string): string {
  const out: string[] = [
    `# MemGate export`,
    '',
    `- Account: ${account}`,
    `- Exported: ${iso(Date.now())}`,
    `- Memories: ${memories.length} (${memories.filter((m) => m.status === 'active').length} active)`,
    '',
  ];
  const byTopic = new Map<string, Memory[]>();
  for (const m of memories) {
    const list = byTopic.get(m.topic) ?? [];
    list.push(m);
    byTopic.set(m.topic, list);
  }
  for (const [topic, list] of [...byTopic.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`## ${topic}`, '');
    for (const m of list) {
      out.push(`### ${m.title}${m.status === 'archived' ? ' (archived)' : ''}`, '');
      out.push(`- id: \`${m.id}\``);
      out.push(`- via: ${m.source_agent}`);
      out.push(`- created: ${iso(m.created_at)} · updated: ${iso(m.updated_at)}`);
      if (m.tags.length) out.push(`- tags: ${m.tags.join(', ')}`);
      if (m.archived_reason) out.push(`- archived reason: ${m.archived_reason}`);
      out.push('', m.content, '');
    }
  }
  return out.join('\n');
}
