import { describe, expect, it } from 'vitest';
import { redirectFormSource } from '../src/index';
import { generateAgentToken, hashToken, randomBase62, TOKEN_RE } from '../src/lib/crypto';
import { escapeLike, excerpt, planSearch, quoteFtsTerm } from '../src/lib/search';
import { archiveInput, searchInput, upsertInput } from '../src/lib/validation';

describe('search planning', () => {
  it('quotes long terms so user text cannot inject FTS syntax', () => {
    expect(quoteFtsTerm('a"b')).toBe('"a""b"');
    const p = planSearch('deploy OR NEAR(x) title:foo*');
    expect(p.ftsAnd).toBe('"deploy" AND "NEAR" AND "title:foo*"');
  });
  it('routes 1–2 character terms (Chinese words) to LIKE', () => {
    const p = planSearch('咖啡');
    expect(p.ftsAnd).toBeNull();
    expect(p.likePatterns).toEqual(['%咖啡%']);
  });
  it('mixes FTS for long terms and LIKE for short ones', () => {
    const p = planSearch('咖啡 燕麦拿铁');
    expect(p.ftsAnd).toBe('"燕麦拿铁"');
    expect(p.likePatterns).toEqual(['%咖啡%']);
  });
  it('escapes LIKE wildcards', () => {
    expect(escapeLike('5%_\\')).toBe('5\\%\\_\\\\');
    expect(planSearch('%_').likePatterns).toEqual(['%\\%\\_%']);
  });
  it('builds trigram and bigram fallbacks for CJK sentences', () => {
    const p = planSearch('用户早上喝什么咖啡');
    expect(p.ftsFuzzy).toContain('"么咖啡"');
    expect(p.bigramPatterns).toContain('%咖啡%');
  });
  it('excerpts around the first match', () => {
    const long = 'x'.repeat(300) + '目标词' + 'y'.repeat(300);
    const e = excerpt(long, ['目标词']);
    expect(e).toContain('目标词');
    expect(e.startsWith('…')).toBe(true);
  });
});

describe('tokens', () => {
  it('generates mg_sk_ tokens with 43 base62 chars and a 10-char prefix', () => {
    const { token, prefix } = generateAgentToken();
    expect(token).toMatch(TOKEN_RE);
    expect(prefix).toBe(token.slice(0, 10));
    expect(new Set(Array.from({ length: 50 }, () => generateAgentToken().token)).size).toBe(50);
  });
  it('hashes with SHA-256 hex', async () => {
    expect(await hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('base62 output uses only the alphabet', () => {
    expect(randomBase62(500)).toMatch(/^[0-9A-Za-z]{500}$/);
  });
});

describe('tool input validation', () => {
  const base = { topic: 'work-prefs', title: 'Editor', content: 'Uses Neovim' };
  it('accepts a valid upsert and dedupes tags', () => {
    const r = upsertInput.parse({ ...base, tags: ['a', 'a', 'b'] });
    expect(r.tags).toEqual(['a', 'b']);
  });
  it.each([
    ['bad topic', { ...base, topic: 'Work Prefs' }],
    ['topic with double hyphen', { ...base, topic: 'a--b' }],
    ['title too long', { ...base, title: 'x'.repeat(121) }],
    ['multi-line title', { ...base, title: 'a\nb' }],
    ['content too long', { ...base, content: '字'.repeat(4001) }],
    ['too many tags', { ...base, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
    ['tag too long', { ...base, tags: ['x'.repeat(33)] }],
    ['unknown field', { ...base, client_name: 'spoofed' }],
    ['bad id', { ...base, id: 'mem_123' }],
    ['missing content', { topic: 'a', title: 'b' }],
  ])('rejects %s', (_, input) => {
    expect(upsertInput.safeParse(input).success).toBe(false);
  });
  it('counts Chinese characters as one each', () => {
    expect(upsertInput.safeParse({ ...base, title: '中'.repeat(120) }).success).toBe(true);
    expect(upsertInput.safeParse({ ...base, content: '中'.repeat(4000) }).success).toBe(true);
  });
  it('limits search', () => {
    expect(searchInput.parse({ query: 'x' }).limit).toBe(5);
    expect(searchInput.safeParse({ query: 'x', limit: 21 }).success).toBe(false);
    expect(searchInput.safeParse({ query: '' }).success).toBe(false);
  });
  it('validates archive ids', () => {
    expect(archiveInput.safeParse({ id: 'mem_0123456789abcdefghijkl' }).success).toBe(true);
    expect(archiveInput.safeParse({ id: "mem_x' OR 1=1" }).success).toBe(false);
  });
});

describe('memory_brief size', () => {
  it('stays within ~500 characters even with long topics and titles', async () => {
    const { callTool } = await import('../src/mcp/tools');
    const topics = Array.from({ length: 30 }, (_, i) => ({ topic: `very-long-topic-name-number-${i}-abcdefghijkl`, count: 99, updated_at: 0 }));
    const recent = Array.from({ length: 5 }, (_, i) => ({ id: `mem_${i}`, topic: topics[i]!.topic, title: '非常长的标题'.repeat(20), updated_at: 0 }));
    const fake = { topics: async () => topics, recent: async () => recent } as never;
    const r = await callTool('memory_brief', {}, fake, { tokenId: 't', clientName: 'c' });
    expect(r.content[0]!.text.length).toBeLessThanOrEqual(520);
  });
});

describe('dev login guard', () => {
  it('is only enabled with DEV_LOGIN=1 on a loopback PUBLIC_URL', async () => {
    const { devLoginEnabled } = await import('../src/auth/routes');
    const env = (DEV_LOGIN: string | undefined, PUBLIC_URL: string) => ({ DEV_LOGIN, PUBLIC_URL }) as never;
    expect(devLoginEnabled(env('1', 'http://localhost:8787'))).toBe(true);
    expect(devLoginEnabled(env('1', 'https://memgate.example.workers.dev'))).toBe(false);
    expect(devLoginEnabled(env(undefined, 'http://localhost:8787'))).toBe(false);
    expect(devLoginEnabled(env('true', 'http://localhost:8787'))).toBe(false);
  });
});

describe('consent page (v3 design)', async () => {
  const { renderConsent } = await import('../src/console/consent');
  const html = renderConsent({
    lang: 'zh',
    details: { clientId: 'c1', clientName: '<b>Evil</b>', redirectHost: 'claude.ai', redirectIsLoopback: false, clientDomain: null } as never,
    handle: 'h',
    user: { id: 'u1', github_login: 'demo', display_name: null, avatar_url: null } as never,
    nonce: 'n0',
    langHref: '/authorize?ui_lang=en',
  });
  it('escapes the client name and keeps the can/cannot lists', () => {
    expect(html).not.toContain('<b>Evil</b>');
    expect(html).toContain('&#60;b&#62;Evil');
    expect(html).toContain('class="cols"');
  });
  it('uses the new palette and same-origin fonts only', () => {
    expect(html).not.toMatch(/#0071E3/i);
    expect(html).toContain('#C23B1E');
    expect(html).toContain('url(/fonts/ibm-plex-sans-latin-400-normal.woff2)');
  });
});

describe('redirectFormSource', () => {
  it('allows the exact callback origin or custom scheme', () => {
    expect(redirectFormSource('http://127.0.0.1:61543/callback')).toBe('http://127.0.0.1:61543');
    expect(redirectFormSource('https://claude.ai/api/mcp/auth_callback')).toBe('https://claude.ai');
    expect(redirectFormSource('cursor://anysphere.cursor-retrieval/oauth/callback')).toBe('cursor:');
  });
  it('drops anything unparseable', () => {
    expect(redirectFormSource(undefined)).toBe('');
    expect(redirectFormSource('not a url')).toBe('');
  });
});
