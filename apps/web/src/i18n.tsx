import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'zh' | 'en';

const zh = {
  nav: { how: '工作原理', features: '特性', connect: '接入', privacy: '隐私', console: '控制台', signIn: '登录', openConsole: '打开控制台', github: 'GitHub' },
  hero: {
    eyebrow: '开源 · 运行在 Cloudflare 上',
    title1: '一份记忆，',
    title2: '所有 AI 共享。',
    sub: 'MemGate 是开源的 AI 记忆网关。Claude、ChatGPT、Cursor、Codex 等通过 MCP 共享同一份长期记忆，你可以在只读控制台中随时查看、搜索与导出。',
    cta: '免费开始',
    secondary: '在 GitHub 查看源码',
    note: '免费托管 · MIT 开源 · 可自行部署',
  },
  how: {
    eyebrow: '工作原理',
    title: '每个 AI\u00a0|都连到同一个网关。',
    sub: '网页端的 AI 通过 OAuth 2.1 授权，本地 Agent 使用 Bearer 令牌或 stdio CLI。所有写入都经过校验、脱敏拦截与审计。',
    clients: 'AI 客户端',
    gateway: 'MemGate 网关',
    gatewayDetail: 'MCP · OAuth 2.1 · 审计',
    store: '记忆库',
    storeDetail: 'D1 · 全文检索',
    you: '你',
    youDetail: '只读控制台',
    steps: [
      { t: '登录并创建令牌', d: '使用 GitHub 登录。网页 AI 直接走 OAuth 授权，本地工具用一次性显示的令牌。' },
      { t: '把 MemGate 加入你的 AI', d: '粘贴一行配置：远程 MCP 地址，或 npx memgate-cli。' },
      { t: 'AI 自动记住与回忆', d: '对话开始时读取记忆快照，回答前先检索，只保存长期有用的事实。' },
    ],
  },
  features: {
    eyebrow: '特性',
    title: '为多 AI 时代|设计的记忆层。',
    items: [
      { t: '多端共享记忆', d: '在 Cursor 里定下的项目约定，到了 ChatGPT 里依然记得。一处写入，处处可用。' },
      { t: '只有 AI 能写', d: '控制台不提供新建或编辑入口。写入只走 MCP，每一条都能追溯到具体的令牌与客户端。' },
      { t: '严格账号隔离', d: '所有查询在数据层强制绑定用户；令牌只存 SHA-256 哈希，可随时吊销。' },
      { t: '中文全文检索', d: '基于 FTS5 trigram 分词，中英文混合检索，短词与自然语言问题都能命中。' },
      { t: '敏感信息拦截', d: '密钥、令牌、私钥、银行卡号、身份证号在入库前被拒绝，并提示 AI 先脱敏。' },
      { t: '开源，可自部署', d: 'MIT 许可。一个 Cloudflare Worker 加 D1 与 KV，几分钟部署到你自己的账号。' },
    ],
  },
  connect: {
    eyebrow: '接入',
    title: '一行配置，|连接你常用的 AI。',
    sub: '网页端 AI 使用 OAuth，无需复制令牌；本地工具在控制台创建令牌后粘贴即可。',
    oauthHint: '在连接器设置中添加自定义 MCP 服务器，填入以下地址，然后按提示登录并授权。',
    tokenHint: '在控制台「访问令牌」中创建令牌，替换下方的 mg_sk_… 占位符。',
    cliHint: '适用于任何支持 stdio MCP 的本地客户端（Claude Desktop、Windsurf、Zed 等）。',
    filledHint: '配置中已填入你的新令牌，复制后粘贴到对应客户端即可。',
  },
  privacy: {
    eyebrow: '隐私与安全',
    title: '坦诚说明：|你的记忆如何被保存。',
    items: [
      { t: '明文存储', d: '记忆以明文存放在 Cloudflare D1 中，以便全文检索。这意味着平台运营者在技术上可以读取它们。' },
      { t: '不要存放秘密', d: '服务端会拦截常见的密钥、密码与证件号，但请不要让 AI 保存任何敏感信息。' },
      { t: '你始终拥有数据', d: '随时导出 JSON 或 Markdown，删除单条记忆，或注销账号清空全部数据。' },
      { t: '想完全掌控？自部署', d: 'MemGate 完全开源。部署到你自己的 Cloudflare 账号，数据只属于你。' },
    ],
    honest: '「只有 AI 能写」是产品层面的约束：控制台不提供编辑入口，所有写入均可追溯到令牌；持有令牌的人仍可直接调用 API，客户端名称也由客户端自报。',
  },
  footer: { license: 'MIT 开源许可', made: '为每一个同时使用多个 AI 的人而做。', selfHost: '自部署指南' },
  login: {
    title: '登录 MemGate',
    sub: '使用 GitHub 账号登录。我们只读取你的公开资料与主邮箱，用于识别你的账号。',
    github: '使用 GitHub 继续',
    dev: '开发者登录（仅本地）',
    notConfigured: '此部署尚未配置 GitHub 登录。',
    errors: {
      github_not_configured: '此部署尚未配置 GitHub 登录，请联系管理员。',
      github_denied: '你取消了 GitHub 授权。',
      github_failed: 'GitHub 登录失败，请重试。',
      state_mismatch: '登录请求已过期，请重新登录。',
      rate_limited: '登录尝试过于频繁，请稍后再试。',
    } as Record<string, string>,
    continueTo: '登录后将继续授权 AI 应用',
    terms: '登录即表示你了解：记忆以明文存储，平台运营者在技术上可以读取。',
    back: '返回首页',
  },
  app: {
    memories: '记忆',
    tokens: '访问令牌',
    audit: '审计日志',
    signOut: '退出登录',
    deleteAccount: '注销账号',
    readOnly: '控制台为只读：记忆只能由 AI 通过 MCP 写入。',
  },
  dash: {
    title: '我的记忆',
    stats: (a: number, t: number, ar: number) => `${a} 条记忆 · ${t} 个主题${ar ? ` · ${ar} 条已归档` : ''}`,
    search: '搜索记忆',
    export: '导出',
    exportJson: '导出为 JSON',
    exportMd: '导出为 Markdown',
    all: '全部',
    topics: '主题',
    archived: '已归档',
    active: '使用中',
    via: (a: string) => `来自 ${a}`,
    empty: '还没有记忆',
    emptySub: '把 MemGate 连接到你的 AI，它们保存的长期记忆会出现在这里。',
    emptyCta: '连接 AI',
    noResults: '没有找到匹配的记忆',
    noResultsSub: '试试更短的关键词，或换一个主题。',
    delete: '删除',
    deleteTitle: '删除这条记忆？',
    deleteBody: '删除后无法恢复，所有已连接的 AI 将不再看到它。此操作会记录在审计日志中。',
    cancel: '取消',
    confirmDelete: '删除记忆',
    deleted: '已删除',
    more: '展开',
    less: '收起',
    loadMore: '加载更多',
    archivedReason: '归档原因',
    created: '创建于',
    updated: '更新于',
  },
  tokens: {
    title: '访问令牌',
    sub: '为每个 AI 客户端创建独立的令牌，便于追溯与随时吊销。',
    create: '新建令牌',
    webTitle: '网页端 AI（Claude.ai、ChatGPT）',
    webSub: '无需令牌。在连接器中添加以下地址，按提示登录并授权，授权记录会出现在下方列表。',
    listTitle: '令牌与授权',
    name: '名称',
    kind: '类型',
    lastUsed: '最近使用',
    created: '创建于',
    never: '从未使用',
    revoke: '吊销',
    revoked: '已吊销',
    bearer: '令牌',
    oauth: 'OAuth',
    empty: '还没有令牌。创建一个，把 MemGate 加入你的第一个 AI。',
    revokeTitle: '吊销此令牌？',
    revokeBody: '使用它的 AI 将立即无法访问你的记忆。已保存的记忆不受影响。',
    confirmRevoke: '吊销',
    createTitle: '新建访问令牌',
    createSub: '给令牌起一个容易辨认的名字，例如「MacBook · Cursor」。',
    namePlaceholder: 'MacBook · Cursor',
    createBtn: '创建令牌',
    createdTitle: '令牌已创建',
    once: '这是唯一一次显示完整令牌。请立即复制并保存到你的 AI 客户端配置中。',
    copy: '复制',
    copied: '已复制',
    done: '完成',
    configTitle: '配置示例',
    lastClient: '最近客户端',
  },
  audit: {
    title: '审计日志',
    sub: '只增不改的记录：每一次写入、归档与删除，来自哪个 AI、何时发生。',
    empty: '还没有记录。',
    actions: {
      create: (c: string) => `${c} 新建了记忆`,
      update: (c: string) => `${c} 更新了记忆`,
      archive: (c: string) => `${c} 归档了记忆`,
      delete_by_user: () => '你在控制台删除了记忆',
      token_create: () => '你创建了访问令牌',
      token_revoke: () => '你吊销了访问令牌',
      oauth_grant: (c: string) => `你授权 ${c} 访问记忆`,
      oauth_ended: (c: string) => `${c} 的授权已失效`,
    } as Record<string, (c: string) => string>,
    loadMore: '加载更多',
    today: '今天',
    yesterday: '昨天',
  },
  account: {
    title: '注销账号',
    body: '这将永久删除你的账号、全部记忆、令牌、OAuth 授权与审计日志，无法恢复。建议先导出数据。',
    confirm: (l: string) => `输入 ${l} 以确认`,
    button: '永久注销',
  },
  common: { loading: '加载中…', error: '出错了，请重试。', close: '关闭', retry: '重试' },
  notFound: { title: '页面不存在', back: '返回首页' },
};

type Dict = typeof zh;

const en: Dict = {
  nav: { how: 'How it works', features: 'Features', connect: 'Connect', privacy: 'Privacy', console: 'Console', signIn: 'Sign in', openConsole: 'Open console', github: 'GitHub' },
  hero: {
    eyebrow: 'Open source · Runs on Cloudflare',
    title1: 'One memory.',
    title2: 'Every AI you use.',
    sub: 'MemGate is an open-source memory gateway for AI. Claude, ChatGPT, Cursor, Claude Code and Codex read and write the same long-term memory over MCP — and you can view, search and export it in a read-only console.',
    cta: 'Get started free',
    secondary: 'View source on GitHub',
    note: 'Free hosted service · MIT licensed · Self-hostable',
  },
  how: {
    eyebrow: 'How it works',
    title: 'Every AI connects to one gateway.',
    sub: 'Web AIs authorize with OAuth 2.1; local agents use a bearer token or the stdio CLI. Every write is validated, screened for secrets and audited.',
    clients: 'AI clients',
    gateway: 'MemGate gateway',
    gatewayDetail: 'MCP · OAuth 2.1 · Audit',
    store: 'Memory store',
    storeDetail: 'D1 · Full-text search',
    you: 'You',
    youDetail: 'Read-only console',
    steps: [
      { t: 'Sign in and create a token', d: 'Sign in with GitHub. Web AIs authorize via OAuth; local tools use a token shown once.' },
      { t: 'Add MemGate to your AI', d: 'Paste one line of config: the remote MCP URL, or npx memgate-cli.' },
      { t: 'Your AIs remember and recall', d: 'They read a brief at the start, search before answering, and save only durable facts.' },
    ],
  },
  features: {
    eyebrow: 'Features',
    title: 'A memory layer for a multi-AI life.',
    items: [
      { t: 'Shared across agents', d: 'Project conventions agreed in Cursor are still known in ChatGPT. Write once, recall everywhere.' },
      { t: 'Only AIs write', d: 'The console has no create or edit buttons. Writes go through MCP only, each traceable to a token and client.' },
      { t: 'Strict isolation', d: 'Every query is bound to your account in the data layer. Tokens are stored as SHA-256 hashes and revocable.' },
      { t: 'Chinese-ready search', d: 'FTS5 trigram indexing handles Chinese, English and mixed queries — short words and full questions alike.' },
      { t: 'Secrets are blocked', d: 'API keys, tokens, private keys, card and ID numbers are rejected before storage, asking the AI to redact.' },
      { t: 'Open source, self-host', d: 'MIT licensed. One Cloudflare Worker with D1 and KV, deployed to your own account in minutes.' },
    ],
  },
  connect: {
    eyebrow: 'Connect',
    title: 'One line of config for the AIs you use.',
    sub: 'Web AIs use OAuth — no token to copy. For local tools, create a token in the console and paste it in.',
    oauthHint: 'Add a custom MCP server in the connector settings with this URL, then sign in and approve.',
    tokenHint: 'Create a token under Tokens in the console and replace the mg_sk_… placeholder.',
    cliHint: 'Works with any local client that supports stdio MCP (Claude Desktop, Windsurf, Zed, …).',
    filledHint: 'Your new token is already filled in. Copy the snippet into the matching client.',
  },
  privacy: {
    eyebrow: 'Privacy & security',
    title: 'An honest account of how your memory is stored.',
    items: [
      { t: 'Stored in plaintext', d: 'Memories are kept in plaintext in Cloudflare D1 so they can be searched. The operator of this service can technically read them.' },
      { t: 'Keep secrets out', d: 'Common keys, passwords and ID numbers are rejected server-side, but never ask an AI to store anything sensitive.' },
      { t: 'Your data, always', d: 'Export JSON or Markdown at any time, delete individual memories, or delete your account to wipe everything.' },
      { t: 'Want full control? Self-host', d: 'MemGate is fully open source. Deploy it to your own Cloudflare account and the data is yours alone.' },
    ],
    honest: '“Only AIs write” is a product guarantee: the console offers no editing, and every write is traceable to a token. Anyone holding a token can still call the API directly, and client names are self-reported.',
  },
  footer: { license: 'MIT licensed', made: 'Made for everyone who works with more than one AI.', selfHost: 'Self-hosting guide' },
  login: {
    title: 'Sign in to MemGate',
    sub: 'Sign in with GitHub. We read only your public profile and primary email to identify your account.',
    github: 'Continue with GitHub',
    dev: 'Developer sign-in (local only)',
    notConfigured: 'GitHub sign-in is not configured on this deployment.',
    errors: {
      github_not_configured: 'GitHub sign-in is not configured on this deployment yet.',
      github_denied: 'GitHub authorization was cancelled.',
      github_failed: 'GitHub sign-in failed. Please try again.',
      state_mismatch: 'The sign-in request expired. Please try again.',
      rate_limited: 'Too many sign-in attempts. Please wait a moment.',
    },
    continueTo: 'After signing in you will continue authorizing the AI app',
    terms: 'By signing in you understand memories are stored in plaintext and the operator can technically read them.',
    back: 'Back to home',
  },
  app: {
    memories: 'Memories',
    tokens: 'Tokens',
    audit: 'Audit log',
    signOut: 'Sign out',
    deleteAccount: 'Delete account',
    readOnly: 'The console is read-only: memories are written only by AIs through MCP.',
  },
  dash: {
    title: 'My memories',
    stats: (a: number, t: number, ar: number) => `${a} ${a === 1 ? 'memory' : 'memories'} · ${t} ${t === 1 ? 'topic' : 'topics'}${ar ? ` · ${ar} archived` : ''}`,
    search: 'Search memories',
    export: 'Export',
    exportJson: 'Export as JSON',
    exportMd: 'Export as Markdown',
    all: 'All',
    topics: 'Topics',
    archived: 'Archived',
    active: 'Active',
    via: (a: string) => `via ${a}`,
    empty: 'No memories yet',
    emptySub: 'Connect MemGate to your AIs and the long-term memories they save will appear here.',
    emptyCta: 'Connect an AI',
    noResults: 'No matching memories',
    noResultsSub: 'Try shorter keywords or another topic.',
    delete: 'Delete',
    deleteTitle: 'Delete this memory?',
    deleteBody: 'This cannot be undone and connected AIs will no longer see it. The deletion is recorded in the audit log.',
    cancel: 'Cancel',
    confirmDelete: 'Delete memory',
    deleted: 'Deleted',
    more: 'Show more',
    less: 'Show less',
    loadMore: 'Load more',
    archivedReason: 'Archived because',
    created: 'Created',
    updated: 'Updated',
  },
  tokens: {
    title: 'Tokens',
    sub: 'Create a separate token for each AI client so every write is traceable and revocable.',
    create: 'New token',
    webTitle: 'Web AIs (Claude.ai, ChatGPT)',
    webSub: 'No token needed. Add this URL as a connector, sign in and approve; the authorization appears in the list below.',
    listTitle: 'Tokens & authorizations',
    name: 'Name',
    kind: 'Type',
    lastUsed: 'Last used',
    created: 'Created',
    never: 'Never used',
    revoke: 'Revoke',
    revoked: 'Revoked',
    bearer: 'Token',
    oauth: 'OAuth',
    empty: 'No tokens yet. Create one to add MemGate to your first AI.',
    revokeTitle: 'Revoke this token?',
    revokeBody: 'AIs using it lose access to your memory immediately. Saved memories are not affected.',
    confirmRevoke: 'Revoke',
    createTitle: 'New access token',
    createSub: 'Give it a recognizable name, such as “MacBook · Cursor”.',
    namePlaceholder: 'MacBook · Cursor',
    createBtn: 'Create token',
    createdTitle: 'Token created',
    once: 'This is the only time the full token is shown. Copy it into your AI client configuration now.',
    copy: 'Copy',
    copied: 'Copied',
    done: 'Done',
    configTitle: 'Configuration',
    lastClient: 'Last client',
  },
  audit: {
    title: 'Audit log',
    sub: 'An append-only record of every write, archive and deletion — which AI, and when.',
    empty: 'Nothing recorded yet.',
    actions: {
      create: (c: string) => `${c} created a memory`,
      update: (c: string) => `${c} updated a memory`,
      archive: (c: string) => `${c} archived a memory`,
      delete_by_user: () => 'You deleted a memory in the console',
      token_create: () => 'You created an access token',
      token_revoke: () => 'You revoked an access token',
      oauth_grant: (c: string) => `You authorized ${c}`,
      oauth_ended: (c: string) => `${c}’s authorization ended`,
    },
    loadMore: 'Load more',
    today: 'Today',
    yesterday: 'Yesterday',
  },
  account: {
    title: 'Delete account',
    body: 'This permanently deletes your account, all memories, tokens, OAuth authorizations and audit history. It cannot be undone. Consider exporting first.',
    confirm: (l: string) => `Type ${l} to confirm`,
    button: 'Delete permanently',
  },
  common: { loading: 'Loading…', error: 'Something went wrong. Please try again.', close: 'Close', retry: 'Retry' },
  notFound: { title: 'Page not found', back: 'Back to home' },
};

const dicts: Record<Lang, Dict> = { zh, en };

interface I18n {
  lang: Lang;
  t: Dict;
  setLang: (l: Lang) => void;
}

const Ctx = createContext<I18n | null>(null);

function initialLang(): Lang {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'zh') return q;
    const saved = localStorage.getItem('mg_lang');
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'zh';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem('mg_lang', l);
    } catch {
      /* ignore */
    }
    // Shared with the server-rendered OAuth consent page.
    document.cookie = `mg_lang=${l}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);
  const value = useMemo(() => ({ lang, t: dicts[lang], setLang }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside provider');
  return v;
}

export function relativeTime(ms: number, lang: Lang): string {
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' });
  if (abs < 60_000) return lang === 'zh' ? '刚刚' : 'just now';
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 7 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day');
  return formatDate(ms, lang);
}

export function formatDate(ms: number, lang: Lang, withTime = false): string {
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', {
    year: 'numeric',
    month: lang === 'zh' ? 'long' : 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(ms);
}
