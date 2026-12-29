import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Lang = 'zh' | 'en';

const zh = {
  nav: { how: '边界', features: '特性', connect: '接入', privacy: '隐私', console: '控制台', signIn: '登录', openConsole: '打开控制台', github: 'GitHub' },
  hero: {
    eyebrow: 'MCP 记忆网关 · MIT 开源',
    title1: '一份记忆',
    title2: '所有 AI 共享',
    sub: '让 Claude、ChatGPT、Cursor、Codex 通过 MCP 读写同一份长期记忆。在 Cursor 里定下的约定，换到 ChatGPT 也记得；每一条都写明出自哪个 AI，随时可查、可搜、可导出。',
    worksWith: '支持的客户端',
    cta: '免费开始',
    secondary: '查看源码',
    selfHost: '自行部署',
    note: '免费托管 · MIT 开源 · 可自行部署',
  },
  how: {
    eyebrow: '工作原理',
    title: '所有 AI，|接入同一个网关',
    sub: '网页端 AI 用 OAuth 一键授权，本地工具运行一条命令、在浏览器里点「授权」即可接入。每次写入都会校验、拦截敏感信息并留下记录。',
    clients: 'AI 客户端',
    gateway: 'MemGate 网关',
    gatewayDetail: '授权 · 校验 · 审计',
    groupWeb: '网页端 · OAuth',
    groupLocal: '本地 · 令牌',
    store: '记忆库',
    storeDetail: 'D1 · 全文检索',
    you: '你',
    youDetail: '只读控制台',
    steps: [
      { t: '用 GitHub 登录', d: '网页端 AI 直接走 OAuth 授权；本地工具在终端登录时会打开浏览器，点「授权」即可，不用复制令牌。' },
      { t: '把 MemGate 加到你的 AI', d: '在终端运行 |npx -y memgate-cli setup|，本机的 Claude Code、Cursor、Codex 等会一次接好；也可以把提示词发给 AI，让它自己接入。' },
      { t: 'AI 自动记住、自动回忆', d: '对话开始时读取记忆摘要，回答前先检索，只保存长期有用的信息。' },
    ],
  },
  sample: {
    caption: '示例：一页由不同 AI 写下的记忆',
    header: '记忆 · 全部',
    count: '12 条',
    badge: '示例',
    entries: [
      { when: '14:32', title: 'TypeScript 严格模式', body: '所有新项目开启 strict 与 noUncheckedIndexedAccess。避免 any；类型收窄优先于类型断言。', topic: 'coding-style', via: '来自 Cursor' },
      { when: '11:05', title: '中文检索方案', body: 'FTS5 使用 trigram 分词；少于 3 个字的查询走 LIKE，自然语言问题再用二元组打分兜底。', topic: 'project-memgate', via: '来自 Claude Code' },
      { when: '昨天', title: '饮食限制', body: '不吃香菜；对花生轻微过敏，点餐时需要避开花生酱与花生油。', topic: 'food', via: '来自 ChatGPT' },
      { when: '周一', title: '基本信息与沟通偏好', body: '常用中文交流，技术术语保留英文。先给结论，再给理由；用列表而不是长段落。', topic: 'profile', via: '来自 Codex' },
    ],
    recallWho: 'Claude ›',
    recallQuery: '花生',
    recallHit: '1 条 · food /「饮食限制」· 来自 ChatGPT',
  },
  bounds: {
    eyebrow: '边界',
    title: '接入的 AI 能做什么，|不能做什么',
    sub: '授权页上写的就是这些规则。所有写入都经过同一条流水线，并留下不可修改的记录。',
    can: '它可以',
    cannot: '它不能',
    canItems: ['读取记忆摘要，搜索和查看你的记忆', '保存新记忆或更新已有记忆', '归档过时的记忆，并写明原因'],
    cannotItems: ['查看或创建访问令牌', '删除记忆，或注销你的账号', '写入密钥、密码、银行卡号、身份证号等敏感信息'],
    pipelineTitle: '每一次写入',
    pipeline: ['鉴权', '限流', '格式校验', '敏感信息拦截', '写入 D1', '审计日志'],
  },
  features: {
    eyebrow: '特性',
    title: '为同时用好几个 AI 的人|设计的记忆层',
    items: [
      { t: '多端共享记忆', d: '在 Cursor 里定下的项目约定，到了 ChatGPT 里依然记得。一处写入，处处可用。' },
      { t: '只有 AI 能写', d: '控制台不提供新建或编辑入口。写入只走 MCP，每一条都能追溯到具体的令牌与客户端。' },
      { t: '严格账号隔离', d: '每次查询都在数据层绑定你的账号；令牌只保存哈希值，可随时撤销。' },
      { t: '中文全文检索', d: '为中文优化的全文检索。中英混排、两三个字的短词、整句提问，都能找到。' },
      { t: '敏感信息拦截', d: '密钥、密码、私钥、银行卡号、身份证号会在写入前被拒绝，并提醒 AI 先脱敏。' },
      { t: '开源，可自部署', d: 'MIT 许可。一个 Cloudflare Worker 加 D1 与 KV，几分钟部署到你自己的账号。' },
    ],
  },
  connect: {
    eyebrow: '接入',
    title: '三步接入你常用的 AI',
    sub: '网页端 AI 走 OAuth 授权；本地工具运行一条命令、在浏览器里点「授权」。全程不用复制令牌。',
    oauthHint: '在连接器设置中添加自定义 MCP 服务器，填入以下地址，然后按提示登录并授权。',
    tokenHint: '在控制台「访问令牌」中创建令牌，替换下方的 mg_sk_… 占位符。',
    cliHint: '适用于任何支持 stdio MCP 的本地客户端（Claude Desktop、Windsurf、Zed 等）。先在终端运行 npx memgate-cli login 登录，配置里不需要令牌。',
    filledHint: '配置中已填入你的新令牌，复制后粘贴到对应客户端即可。',
    path: '路径：',
    clientLabel: '选择客户端',
    manual: '或者手动配置（使用令牌）',
    cliTitle: '最省事：在终端运行一条命令',
    cliHint2: '会打开浏览器，你点「授权」；然后它检测本机的 Claude Code、Cursor、Codex、Claude Desktop、Windsurf、Gemini CLI，逐个问你要不要接入。配置文件里不写令牌。',
    cliSsh: '在 SSH 或没有浏览器的机器上，它会显示一个 8 位代码，用任意设备打开 /device 输入即可。',
  },
  prompt: {
    title: '复制给 AI 的提示词',
    kindAgent: '能改自己配置的 AI',
    kindChat: '网页聊天 AI',
    kindLabel: 'AI 类型',
    agentHint: '适用于 Claude Code、Cursor、Codex 等命令行或编辑器里的 AI：粘贴后它会运行一条命令接入（你在浏览器里点「授权」），验证连接，并按规则读写记忆。',
    chatHint: '先在 Claude.ai 或 ChatGPT 里添加连接器，再把这段粘贴到对话开头，或放进项目说明、自定义指令。',
    copy: '复制提示词',
    copied: '已复制',
    short: '复制一句话版本',
    placeholder: '首选的命令方式不需要令牌；只有 AI 不能运行命令、需要手动配置时，才会向你要令牌。',
    preview: '提示词预览',
  },
  privacy: {
    eyebrow: '隐私与安全',
    title: '坦诚说明：|你的记忆如何保存',
    items: [
      { t: '明文存储', d: '记忆以明文存放在 Cloudflare D1 中，以便全文检索。这意味着平台运营者在技术上可以读取它们。' },
      { t: '不要存放秘密', d: '服务端会拦截常见的密钥、密码与证件号，但请不要让 AI 保存任何敏感信息。' },
      { t: '你始终拥有数据', d: '随时导出 JSON 或 Markdown，删除单条记忆，或注销账号清空全部数据。删除立即生效，数据库的时间点备份会在 30 天内自然过期。' },
      { t: '想完全掌控？自己部署', d: 'MemGate 完全开源。部署到你自己的 Cloudflare 账号，数据只属于你。' },
    ],
    honest: '「只有 AI 能写」是产品层面的约束：控制台不提供编辑入口，所有写入均可追溯到令牌；持有令牌的人仍可直接调用 API，客户端名称也由客户端自报。',
  },
  footer: { license: 'MIT 开源许可', made: '为每一个同时使用多个 AI 的人而做。', selfHost: '自部署指南', privacy: '隐私政策', terms: '服务条款', support: '支持' },
  meta: { title: 'MemGate · 一份记忆，所有 AI 共享' },
  login: {
    title: '登录 MemGate',
    sub: '使用 GitHub 账号登录。我们只读取你的公开资料与主邮箱，用于识别你的账号。',
    github: '使用 GitHub 继续',
    dev: '开发者登录（仅本地）',
    notConfigured: '此站点暂未开放登录。你可以部署自己的 MemGate 实例。',
    guide: '查看部署指南',
    errors: {
      github_not_configured: '此部署尚未配置 GitHub 登录，请联系管理员。',
      github_denied: '你取消了 GitHub 授权。',
      github_failed: 'GitHub 登录失败，请重试。',
      state_mismatch: '登录请求已过期，请重新登录。',
      rate_limited: '登录尝试过于频繁，请稍后再试。',
      review_failed: '邮箱或密码不正确。',
    } as Record<string, string>,
    reviewLink: '应用审核账号登录',
    reviewTitle: '审核账号登录',
    reviewSub: '仅供应用目录审核人员使用的演示账号，内含示例记忆。普通用户请使用 GitHub 登录。',
    email: '邮箱',
    password: '密码',
    reviewSubmit: '登录演示账号',
    reviewBack: '改用 GitHub 登录',
    continueTo: '登录后将继续授权 AI 应用',
    continueCli: '登录后将继续授权终端（memgate-cli）',
    terms: '登录即表示你已了解：记忆以明文存储，服务运营者在技术上可以读取。',
    policies: '隐私政策与服务条款',
    back: '返回首页',
  },
  app: {
    memories: '记忆',
    tokens: '访问令牌',
    audit: '审计日志',
    signOut: '退出登录',
    deleteAccount: '注销账号',
    nav: '控制台导航',
    workspace: '工作区',
    readOnly: '控制台只读。记忆只能由 AI 通过 MCP 写入，你可以查看、导出或删除。',
  },
  dash: {
    title: '我的记忆',
    stats: (a: number, t: number, ar: number) => `共 ${a} 条使用中 · ${t} 个主题${ar ? ` · ${ar} 条已归档` : ''}`,
    unit: '条记忆',
    unitArchived: '条已归档',
    source: '来源',
    unknownSource: '未知来源',
    detail: '记忆详情',
    clearFilters: '清除筛选',
    backToActive: '返回使用中',
    emptySteps: ['新建一个访问令牌，或在网页端 AI 里添加连接器', '把配置粘贴到你的 AI 客户端', '和 AI 正常对话，它会自己决定记住什么'],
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
    emptyHint: '推荐先连接你最常用的那个 AI。',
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
    archivedReason: '归档原因：',
    created: '创建于',
    updated: '更新于',
  },
  tokens: {
    title: '访问令牌',
    sub: '一个令牌可以给所有 AI 共用，每条记忆仍会记下是哪个 AI 写的。想按设备分开撤销时，再多建几个。',
    create: '新建令牌',
    localTitle: '本机 AI 工具：一条命令',
    localClients: 'Claude Code、Cursor、Codex、Claude Desktop 等',
    webTitle: '网页端 AI 无需令牌',
    webSub: '在连接器中添加以下地址，按提示登录并授权即可，授权记录会出现在下方列表。',
    listTitle: '令牌与授权',
    name: '名称',
    kind: '类型',
    lastUsed: '最近使用',
    created: '创建于',
    never: '从未使用',
    revoke: '撤销',
    revoked: '已撤销',
    bearer: '本地令牌',
    oauth: '网页授权',
    empty: '还没有令牌。创建一个，把 MemGate 加入你的第一个 AI。',
    revokeTitle: '撤销这个令牌？',
    revokeBody: '使用它的 AI 将立即无法访问你的记忆。已保存的记忆不受影响。',
    revokeOAuthTitle: '撤销这个授权？',
    confirmRevoke: '撤销',
    createTitle: '新建访问令牌',
    createSub: '一个令牌就能给所有 AI 用，每条记忆会自动标明来自哪个 AI。叫它「通用令牌」就好；想按设备分开撤销时，再另建。',
    namePlaceholder: '通用令牌',
    createBtn: '创建令牌',
    createdTitle: '令牌已创建',
    once: '关闭此窗口后将无法再次查看完整令牌，请立即复制保存。',
    copy: '复制',
    copied: '已复制',
    done: '我已保存令牌',
    notCopied: '还没有复制令牌，关闭后将无法再次查看。仍要关闭？',
    backToCopy: '返回复制',
    closeAnyway: '仍然关闭',
    configTitle: '配置示例',
    lastClient: '最近客户端：',
    usedBy: '用过的 AI',
    usedByNone: '还没有 AI 用过',
    promptTitle: '让 AI 自己接入',
    promptSub: '把提示词发给任意 AI，它会自己完成接入。新建令牌后，弹窗里的提示词会带上真实令牌。',
    webClients: 'Claude.ai、ChatGPT 等网页端',
    prefix: '前缀',
    actions: '操作',
    activeCount: (a: number, n: number) => `${a} 个有效 · 共 ${n} 个`,
  },
  audit: {
    title: '审计日志',
    sub: '每一次写入、归档和删除都记录在这里，且不可修改：哪个 AI 做的、何时发生，一目了然。',
    reason: '归档原因：',
    retention: '记录保留 180 天。',
    empty: '还没有记录。',
    actions: {
      create: (c: string) => `${c} 新建了记忆`,
      update: (c: string) => `${c} 更新了记忆`,
      archive: (c: string) => `${c} 归档了记忆`,
      delete_by_user: () => '你在控制台删除了记忆',
      token_create: () => '你创建了访问令牌',
      token_revoke: () => '你撤销了访问令牌',
      cli_login: () => '你在终端登录了 memgate-cli，新建了令牌',
      cli_logout: () => 'memgate-cli 退出登录，令牌已撤销',
      oauth_grant: (c: string) => `你授权 ${c} 访问记忆`,
      oauth_ended: (c: string) => `${c} 的授权已失效`,
    } as Record<string, (c: string) => string>,
    loadMore: '加载更多',
    today: '今天',
    yesterday: '昨天',
    count: (n: number) => `${n} 条`,
  },
  account: {
    title: '注销账号',
    body: '这将永久删除你的账号、全部记忆、令牌、网页授权与审计日志，无法恢复，建议先导出数据。数据库的时间点备份会在 30 天内自然过期。',
    confirm: (l: string) => `输入 ${l} 以确认`,
    button: '永久注销',
  },
  common: { loading: '加载中…', error: '出错了，请重试。', close: '关闭', retry: '重试', lang: '语言', more: '更多' },
  notFound: { title: '这一页不在记忆里', sub: '链接可能写错了，或者页面已经移走。', back: '返回首页', console: '打开控制台' },
};

type Dict = typeof zh;

const en: Dict = {
  nav: { how: 'Boundaries', features: 'Features', connect: 'Connect', privacy: 'Privacy', console: 'Console', signIn: 'Sign in', openConsole: 'Open console', github: 'GitHub' },
  hero: {
    eyebrow: 'MCP memory gateway · MIT',
    title1: 'One memory',
    title2: 'Every AI you use',
    sub: 'Claude, ChatGPT, Cursor and Codex read and write one long-term memory over MCP. A convention agreed in Cursor is still known in ChatGPT, every entry says which AI wrote it, and it is always yours to search and export.',
    worksWith: 'Works with',
    cta: 'Get started free',
    secondary: 'View source',
    selfHost: 'Self-host',
    note: 'Free hosted service · MIT licensed · Self-hostable',
  },
  how: {
    eyebrow: 'How it works',
    title: 'Every AI connects|to one gateway',
    sub: 'Web AIs authorize with one click over OAuth; local tools run one command and you click Authorize in the browser. Every write is checked, screened for secrets and recorded.',
    clients: 'AI clients',
    gateway: 'MemGate gateway',
    gatewayDetail: 'Authorize · Check · Audit',
    groupWeb: 'Web · OAuth',
    groupLocal: 'Local · Token',
    store: 'Memory store',
    storeDetail: 'D1 · Full-text search',
    you: 'You',
    youDetail: 'Read-only console',
    steps: [
      { t: 'Sign in with GitHub', d: 'Web AIs authorize over OAuth; local tools open your browser when they sign in and you click Authorize. No token to copy.' },
      { t: 'Add MemGate to your AI', d: 'Run |npx -y memgate-cli setup| in a terminal and Claude Code, Cursor, Codex and friends on that computer are connected at once; or send a prompt to an AI and let it set itself up.' },
      { t: 'Your AIs remember and recall', d: 'They read a brief at the start, search before answering, and save only what stays useful.' },
    ],
  },
  sample: {
    caption: 'Sample: one page of memories written by different AIs',
    header: 'Memories · All',
    count: '12',
    badge: 'Sample',
    entries: [
      { when: '14:32', title: 'TypeScript strict mode', body: 'Every new project enables strict and noUncheckedIndexedAccess. No any; narrow types instead of asserting them.', topic: 'coding-style', via: 'via Cursor' },
      { when: '11:05', title: 'Chinese search approach', body: 'FTS5 with the trigram tokenizer; queries under 3 characters use LIKE, and natural questions fall back to bigram scoring.', topic: 'project-memgate', via: 'via Claude Code' },
      { when: 'Yest.', title: 'Dietary restrictions', body: 'No coriander. Mild peanut allergy: avoid peanut butter and peanut oil when ordering.', topic: 'food', via: 'via ChatGPT' },
      { when: 'Mon', title: 'Profile and how to talk to me', body: 'Prefers Chinese with English technical terms. Conclusion first, then reasons; lists over long paragraphs.', topic: 'profile', via: 'via Codex' },
    ],
    recallWho: 'Claude ›',
    recallQuery: 'peanut',
    recallHit: '1 hit · food / “Dietary restrictions” · via ChatGPT',
  },
  bounds: {
    eyebrow: 'Boundaries',
    title: 'What a connected AI can and cannot do',
    sub: 'These are the same rules shown on the authorization page. Every write goes through one pipeline and leaves a record that cannot be changed.',
    can: 'It can',
    cannot: 'It cannot',
    canItems: ['Read your memory brief, search and read memories', 'Save new memories or update existing ones', 'Archive outdated memories, with a reason'],
    cannotItems: ['See or create access tokens', 'Delete memories or your account', 'Store secrets such as keys, passwords, card or ID numbers'],
    pipelineTitle: 'Every write',
    pipeline: ['Auth', 'Rate limit', 'Validate', 'Secret screening', 'Write to D1', 'Audit log'],
  },
  features: {
    eyebrow: 'Features',
    title: 'A memory layer for people who use more than one AI',
    items: [
      { t: 'Shared across agents', d: 'Project conventions agreed in Cursor are still known in ChatGPT. Write once, recall everywhere.' },
      { t: 'Only AIs write', d: 'The console has no create or edit buttons. Writes go through MCP only, each traceable to a token and client.' },
      { t: 'Strict isolation', d: 'Every query is bound to your account in the data layer. Tokens are stored only as hashes and can be revoked anytime.' },
      { t: 'Chinese-ready search', d: 'Full-text search tuned for Chinese: mixed Chinese and English, two-character words and whole questions all match.' },
      { t: 'Secrets are blocked', d: 'API keys, tokens, private keys, card and ID numbers are rejected before storage, asking the AI to redact.' },
      { t: 'Open source, self-host', d: 'MIT licensed. One Cloudflare Worker with D1 and KV, deployed to your own account in minutes.' },
    ],
  },
  connect: {
    eyebrow: 'Connect',
    title: 'Connect the AIs you use in three steps',
    sub: 'Web AIs use OAuth; local tools run one command and you click Authorize in the browser. No token to copy anywhere.',
    oauthHint: 'Add a custom MCP server in the connector settings with this URL, then sign in and approve.',
    tokenHint: 'Create a token under Tokens in the console and replace the mg_sk_… placeholder.',
    cliHint: 'Works with any local client that supports stdio MCP (Claude Desktop, Windsurf, Zed, …). Run npx memgate-cli login once first; the config needs no token.',
    filledHint: 'Your new token is already filled in. Copy the snippet into the matching client.',
    path: 'Path:',
    clientLabel: 'Choose a client',
    manual: 'Or configure it by hand (with a token)',
    cliTitle: 'Easiest: one command in a terminal',
    cliHint2: 'It opens your browser and you click Authorize; then it finds Claude Code, Cursor, Codex, Claude Desktop, Windsurf and Gemini CLI on this computer and asks before adding MemGate to each. No config file gets the token.',
    cliSsh: 'Over SSH or on a machine without a browser it shows an 8-character code; enter it at /device on any device.',
  },
  prompt: {
    title: 'Prompt to copy to your AI',
    kindAgent: 'AIs that edit their own config',
    kindChat: 'Chat AIs',
    kindLabel: 'Kind of AI',
    agentHint: 'For Claude Code, Cursor, Codex and other CLI or editor agents: paste it and the AI runs one command to connect (you click Authorize in the browser), verifies the connection and follows the memory rules.',
    chatHint: 'Add the connector in Claude.ai or ChatGPT first, then paste this at the start of a chat or into project or custom instructions.',
    copy: 'Copy prompt',
    copied: 'Copied',
    short: 'Copy one-line version',
    placeholder: 'The preferred command needs no token; the AI asks you for one only if it cannot run commands and has to configure by hand.',
    preview: 'Prompt preview',
  },
  privacy: {
    eyebrow: 'Privacy & security',
    title: 'An honest account of|how your memory is stored',
    items: [
      { t: 'Stored in plaintext', d: 'Memories are kept in plaintext in Cloudflare D1 so they can be searched. The operator of this service can technically read them.' },
      { t: 'Keep secrets out', d: 'Common keys, passwords and ID numbers are rejected server-side, but never ask an AI to store anything sensitive.' },
      { t: 'Your data, always', d: 'Export JSON or Markdown at any time, delete individual memories, or delete your account to wipe everything. Deletion is immediate; database point-in-time backups age out within 30 days.' },
      { t: 'Want full control? Self-host', d: 'MemGate is fully open source. Deploy it to your own Cloudflare account and the data is yours alone.' },
    ],
    honest: '“Only AIs write” is a product-level constraint: the console offers no editing, and every write is traceable to a token. Anyone holding a token can still call the API directly, and client names are self-reported.',
  },
  footer: { license: 'MIT licensed', made: 'Made for everyone who works with more than one AI.', selfHost: 'Self-hosting guide', privacy: 'Privacy', terms: 'Terms', support: 'Support' },
  meta: { title: 'MemGate · One memory for every AI' },
  login: {
    title: 'Sign in to MemGate',
    sub: 'Sign in with GitHub. We read only your public profile and primary email to identify your account.',
    github: 'Continue with GitHub',
    dev: 'Developer sign-in (local only)',
    notConfigured: 'Sign-in is not open on this site yet. You can deploy your own MemGate instance.',
    guide: 'Read the deployment guide',
    errors: {
      github_not_configured: 'GitHub sign-in is not configured on this deployment yet.',
      github_denied: 'GitHub authorization was cancelled.',
      github_failed: 'GitHub sign-in failed. Please try again.',
      state_mismatch: 'The sign-in request expired. Please try again.',
      rate_limited: 'Too many sign-in attempts. Please wait a moment.',
      review_failed: 'The email or password is incorrect.',
    },
    reviewLink: 'App review sign-in',
    reviewTitle: 'Review account sign-in',
    reviewSub: 'A demo account with sample memories, for app directory reviewers only. Everyone else signs in with GitHub.',
    email: 'Email',
    password: 'Password',
    reviewSubmit: 'Sign in to the demo account',
    reviewBack: 'Use GitHub instead',
    continueTo: 'After signing in you will continue authorizing the AI app',
    continueCli: 'After signing in you will continue authorizing your terminal (memgate-cli)',
    terms: 'By signing in you understand memories are stored in plaintext and the operator can technically read them.',
    policies: 'Privacy policy and terms',
    back: 'Back to home',
  },
  app: {
    memories: 'Memories',
    tokens: 'Tokens',
    audit: 'Audit log',
    signOut: 'Sign out',
    deleteAccount: 'Delete account',
    nav: 'Console navigation',
    workspace: 'Workspace',
    readOnly: 'The console is read-only: memories are written only by AIs through MCP.',
  },
  dash: {
    title: 'My memories',
    stats: (a: number, t: number, ar: number) => `${a} active · ${t} ${t === 1 ? 'topic' : 'topics'}${ar ? ` · ${ar} archived` : ''}`,
    unit: 'memories',
    unitArchived: 'archived',
    source: 'Source',
    unknownSource: 'Unknown source',
    detail: 'Memory details',
    clearFilters: 'Clear filters',
    backToActive: 'Back to active',
    emptySteps: ['Create an access token, or add a connector in a web AI', 'Paste the config into your AI client', 'Talk as usual; the AI decides what is worth remembering'],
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
    emptyHint: 'Start with the AI you use most.',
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
    archivedReason: 'Archived because: ',
    created: 'Created',
    updated: 'Updated',
  },
  tokens: {
    title: 'Tokens',
    sub: 'One token can be shared by all of your AIs; every memory still records which AI wrote it. Create more only if you want to revoke devices separately.',
    create: 'New token',
    localTitle: 'Local AI tools: one command',
    localClients: 'Claude Code, Cursor, Codex, Claude Desktop and more',
    webTitle: 'Web AIs need no token',
    webSub: 'Add this URL as a connector, sign in and approve; the authorization appears in the list below.',
    listTitle: 'Tokens & authorizations',
    name: 'Name',
    kind: 'Type',
    lastUsed: 'Last used',
    created: 'Created',
    never: 'Never used',
    revoke: 'Revoke',
    revoked: 'Revoked',
    bearer: 'Local token',
    oauth: 'Web OAuth',
    empty: 'No tokens yet. Create one to add MemGate to your first AI.',
    revokeTitle: 'Revoke this token?',
    revokeBody: 'AIs using it lose access to your memory immediately. Saved memories are not affected.',
    revokeOAuthTitle: 'Revoke this authorization?',
    confirmRevoke: 'Revoke',
    createTitle: 'New access token',
    createSub: 'One token works for all of your AIs, and each memory is labeled with the AI that wrote it. “Universal token” is a fine name; create more only to revoke devices separately.',
    namePlaceholder: 'Universal token',
    createBtn: 'Create token',
    createdTitle: 'Token created',
    once: "You won't be able to see this token again after closing. Copy it now.",
    copy: 'Copy',
    copied: 'Copied',
    done: "I've saved it",
    notCopied: "You haven't copied the token yet, and it can't be shown again after closing. Close anyway?",
    backToCopy: 'Back to copy',
    closeAnyway: 'Close anyway',
    configTitle: 'Configuration',
    lastClient: 'Last client: ',
    usedBy: 'Used by',
    usedByNone: 'Not used yet',
    promptTitle: 'Let an AI set itself up',
    promptSub: 'Send the prompt to any AI and it connects itself. After you create a token, the prompt in the dialog includes the real token.',
    webClients: 'Claude.ai, ChatGPT and other web apps',
    prefix: 'Prefix',
    actions: 'Actions',
    activeCount: (a: number, n: number) => `${a} active · ${n} total`,
  },
  audit: {
    title: 'Audit log',
    sub: 'Every write, archive and deletion is recorded here and cannot be changed: which AI did it, and when.',
    reason: 'Archived because: ',
    retention: 'Entries are kept for 180 days.',
    empty: 'Nothing recorded yet.',
    actions: {
      create: (c: string) => `${c} created a memory`,
      update: (c: string) => `${c} updated a memory`,
      archive: (c: string) => `${c} archived a memory`,
      delete_by_user: () => 'You deleted a memory in the console',
      token_create: () => 'You created an access token',
      token_revoke: () => 'You revoked an access token',
      cli_login: () => 'You signed in memgate-cli in a terminal (new token)',
      cli_logout: () => 'memgate-cli signed out; its token was revoked',
      oauth_grant: (c: string) => `You authorized ${c}`,
      oauth_ended: (c: string) => `${c}’s authorization ended`,
    },
    loadMore: 'Load more',
    today: 'Today',
    yesterday: 'Yesterday',
    count: (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`,
  },
  account: {
    title: 'Delete account',
    body: 'This permanently deletes your account, all memories, tokens, web authorizations and audit history. It cannot be undone; consider exporting first. Database point-in-time backups age out within 30 days.',
    confirm: (l: string) => `Type ${l} to confirm`,
    button: 'Delete permanently',
  },
  common: { loading: 'Loading…', error: 'Something went wrong. Please try again.', close: 'Close', retry: 'Retry', lang: 'Language', more: 'More' },
  notFound: { title: 'This page is not in memory', sub: 'The link may be mistyped, or the page has moved.', back: 'Back to home', console: 'Open console' },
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
    document.title = dicts[lang].meta.title;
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
  const n = (unit: number) => Math.round(abs / unit);
  if (lang === 'zh') {
    // Own format so numbers are spaced from CJK ("3 分钟前"), matching the rest of the UI.
    const sfx = diff < 0 ? '前' : '后';
    if (abs < 3_600_000) return `${n(60_000)} 分钟${sfx}`;
    if (abs < 86_400_000) return `${n(3_600_000)} 小时${sfx}`;
    const d = n(86_400_000);
    if (d === 1) return diff < 0 ? '昨天' : '明天';
    if (abs < 7 * 86_400_000) return `${d} 天${sfx}`;
    return formatDate(ms, lang);
  }
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 7 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day');
  return formatDate(ms, lang);
}

/** Quote a user-provided title: 「…」 in Chinese, “…” in English. */
export function quote(text: string, lang: Lang): string {
  return lang === 'zh' ? `「${text}」` : `“${text}”`;
}

export function formatDate(ms: number, lang: Lang, withTime = false, omitCurrentYear = false): string {
  const sameYear = new Date(ms).getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', {
    year: omitCurrentYear && sameYear ? undefined : 'numeric',
    month: lang === 'zh' ? 'long' : 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(ms);
}
