/**
 * OAuth consent page (server-rendered, no JavaScript). Every client-supplied string is escaped.
 * Visual language matches the console SPA.
 */
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import type { UserRow } from '../repo';

export type Lang = 'zh' | 'en';

export const escapeHtml = (v: string) => v.replace(/[&<>"'`]/g, (ch) => `&#${ch.charCodeAt(0)};`);

const T = {
  zh: {
    title: (n: string) => `授权 ${n} 访问 MemGate`,
    heading: (n: string) => `允许 <span class="hl">${n}</span> 使用你的记忆？`,
    sub: '该应用请求连接你的 MemGate 记忆库，以便在对话中读取和保存长期记忆。',
    signedIn: '当前账号',
    can: '它将可以',
    cannot: '它不能',
    canItems: ['读取记忆摘要，搜索和查看你的记忆', '保存新的记忆或更新已有记忆（写入会记录在审计日志中）', '归档过时的记忆'],
    cannotItems: ['查看或创建访问令牌', '删除记忆或注销你的账号'],
    redirect: '授权完成后将返回',
    unverified: '此应用的名称由其自行注册声明，MemGate 无法验证。请确认你正在从该应用发起连接。',
    verified: (d: string) => `由 <strong>${d}</strong> 发布的应用。`,
    loopback: '授权将发送到你电脑上的本地应用。只有在你刚刚从该应用发起登录时才继续。',
    allow: '允许访问',
    deny: '拒绝',
    revoke: '你可以随时在「访问令牌」页面撤销此授权。',
    lang: '语言',
    errorTitle: '无法完成授权',
    errorBack: '返回控制台',
  },
  en: {
    title: (n: string) => `Authorize ${n} · MemGate`,
    heading: (n: string) => `Allow <span class="hl">${n}</span> to use your memory?`,
    sub: 'This AI app wants to connect to your MemGate memory so it can read and save long-term memories in conversations.',
    signedIn: 'Signed in as',
    can: 'It will be able to',
    cannot: 'It cannot',
    canItems: ['Read your memory brief, search and read your memories', 'Save new memories or update existing ones (every write is audited)', 'Archive outdated memories'],
    cannotItems: ['See or create access tokens', 'Delete memories or your account'],
    redirect: 'After approval you will return to',
    unverified: 'This app registered its own name; MemGate cannot verify it. Continue only if you started connecting from this app.',
    verified: (d: string) => `Published by <strong>${d}</strong>.`,
    loopback: 'Access will be sent to an app on your computer. Continue only if you just started signing in from it.',
    allow: 'Allow access',
    deny: 'Deny',
    revoke: 'You can revoke this access at any time on the Tokens page.',
    lang: 'Language',
    errorTitle: 'Authorization could not be completed',
    errorBack: 'Back to console',
  },
} as const;

export const LOGO_SVG = `<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#C23B1E"/><path d="M9.5 24V14.5a6.5 6.5 0 0 1 13 0V24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="square"/><path d="M13.75 24v-8.75a2.25 2.25 0 0 1 4.5 0V24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="square" opacity=".6"/></svg>`;

// Lucide-style 16px glyphs, 1.75 stroke, same set as the console.
const svg = (d: string, color: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const check = svg('<path d="M20 6 9 17l-5-5"/>', '#2D6A3E');
const cross = svg('<path d="M18 6 6 18M6 6l12 12"/>', '#6B675F');
const warn = svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>', '#7A4A0C');

export const STYLE = `
@font-face{font-family:"IBM Plex Sans";font-weight:400;font-display:swap;src:url(/fonts/ibm-plex-sans-latin-400-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+2000-201B,U+201E-2025,U+2027-206F,U+20AC,U+2122}
@font-face{font-family:"IBM Plex Sans";font-weight:500;font-display:swap;src:url(/fonts/ibm-plex-sans-latin-500-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+2000-201B,U+201E-2025,U+2027-206F,U+20AC,U+2122}
@font-face{font-family:"IBM Plex Sans";font-weight:600;font-display:swap;src:url(/fonts/ibm-plex-sans-latin-600-normal.woff2) format("woff2");unicode-range:U+0000-00FF,U+2000-201B,U+201E-2025,U+2027-206F,U+20AC,U+2122}
@font-face{font-family:"IBM Plex Mono";font-weight:500;font-display:swap;src:url(/fonts/ibm-plex-mono-latin-500-normal.woff2) format("woff2");unicode-range:U+0000-00FF}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:"IBM Plex Sans",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC","Noto Sans SC",sans-serif;
background:#F7F6F3;color:#1C1B19;min-height:100vh;display:flex;flex-direction:column;-webkit-font-smoothing:antialiased}
.mono{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace}
header{display:flex;align-items:center;justify-content:space-between;height:56px;padding:0 32px;max-width:1200px;width:100%;margin:0 auto}
.brand{display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px;color:#1C1B19;text-decoration:none;border-radius:6px}
.seg{display:inline-flex;align-items:center;height:32px;padding:2px;border-radius:6px;border:1px solid #E3E0D8;background:#EFEDE8;font-size:12px;font-weight:500}
.seg a{display:flex;align-items:center;justify-content:center;height:26px;min-width:32px;padding:0 6px;border-radius:4px;color:#6B675F;text-decoration:none}
.seg a:hover{color:#1C1B19}
.seg a[aria-current]{background:#fff;color:#1C1B19;box-shadow:0 0 0 1px #CFCBC2}
main{flex:1;display:flex;align-items:flex-start;justify-content:center;padding:32px 20px 56px}
.card{width:100%;max-width:520px;background:#fff;border:1px solid #E3E0D8;border-radius:10px;padding:32px}
.pair{display:flex;align-items:center;gap:10px;margin-bottom:20px}
.app{width:36px;height:36px;border-radius:8px;background:#EFEDE8;border:1px solid #E3E0D8;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:600;color:#1C1B19}
.dots{display:flex;gap:4px}.dots i{width:3px;height:3px;border-radius:50%;background:#8C887F;display:block}
.mg{width:36px;height:36px;display:flex;align-items:center;justify-content:center}.mg svg{width:36px;height:36px}
h1{font-size:22px;line-height:1.4;font-weight:600;word-break:break-word}
.hl{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;font-weight:500;background:#EFEDE8;border-radius:4px;padding:0 6px}
.sub{margin-top:8px;font-size:14px;line-height:1.7;color:#45423C}
.who{margin-top:20px;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;border:1px solid #E3E0D8}
.avatar{width:28px;height:28px;border-radius:50%;background:#E4E0D7;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:#45423C;overflow:hidden;flex:none}
.avatar img{width:100%;height:100%;object-fit:cover}
.who small{display:block;font-size:12px;color:#6B675F}.who b{font-size:14px;font-weight:500}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:24px}
h2{font-size:13px;font-weight:600;color:#1C1B19;padding-bottom:8px;border-bottom:1px solid #E3E0D8}
ul{list-style:none}
li{display:flex;gap:8px;align-items:flex-start;font-size:14px;line-height:1.6;color:#45423C;padding:8px 0;border-bottom:1px solid #E3E0D8}
li svg{flex:none;margin-top:3px}
.note{margin-top:20px;font-size:13px;line-height:1.6;color:#6B675F}
.note strong{color:#1C1B19;font-weight:600}
.host{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;font-size:13px;color:#1C1B19;word-break:break-all}
.warn{display:flex;gap:8px;margin-top:12px;font-size:13px;line-height:1.6;color:#7A4A0C;background:#FBF3E2;padding:10px 12px;border-radius:8px}
.warn svg{flex:none;margin-top:2px}
form{display:flex;gap:8px;margin-top:24px;justify-content:flex-end}
button{height:40px;padding:0 18px;border-radius:6px;font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:background .15s ease}
.primary{background:#1C1B19;color:#fff;border:0}
.primary:hover{background:#33312D}
.secondary{background:#fff;color:#1C1B19;border:1px solid #CFCBC2}
.secondary:hover{background:#EAE7E0}
button:focus-visible,a:focus-visible{outline:2px solid #1C1B19;outline-offset:2px}
.foot{margin-top:16px;font-size:12px;color:#6B675F}
.err a{display:inline-flex;margin-top:24px;height:36px;align-items:center;padding:0 14px;border-radius:6px;background:#1C1B19;color:#fff;text-decoration:none;font-size:14px;font-weight:500}
@media (max-width:520px){.card{padding:24px 20px}h1{font-size:19px}header{padding:0 20px}.cols{grid-template-columns:1fr;gap:16px}form{flex-direction:column-reverse}form button{width:100%;height:44px}}
`;

/** Two-segment language control, same look as the console's; the other language is a link. */
export function langToggle(lang: Lang, otherHref: string, label: string) {
  const seg = (l: Lang, text: string) =>
    l === lang ? `<a aria-current="true" lang="${l === 'zh' ? 'zh-CN' : 'en'}">${text}</a>` : `<a href="${escapeHtml(otherHref)}" lang="${l === 'zh' ? 'zh-CN' : 'en'}">${text}</a>`;
  return `<nav class="seg" aria-label="${label}">${seg('zh', '中')}${seg('en', 'EN')}</nav>`;
}

export function shell(lang: Lang, title: string, body: string, nonce: string, langHref: string, extraCss = '') {
  const t = T[lang];
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style nonce="${nonce}">${STYLE}${extraCss}</style>
</head>
<body>
<header><a class="brand" href="/">${LOGO_SVG}<span>MemGate</span></a>${langToggle(lang, langHref, t.lang)}</header>
<main>${body}</main>
</body>
</html>`;
}

export function renderConsent(opts: {
  lang: Lang;
  details: ConsentDescription;
  handle: string;
  user: UserRow;
  nonce: string;
  langHref: string;
}): string {
  const { lang, details, handle, user, nonce } = opts;
  const t = T[lang];
  const name = escapeHtml(details.clientName || details.clientId);
  const initial = escapeHtml([...(details.clientName || '?').trim()][0]?.toUpperCase() ?? '?');
  const login = escapeHtml(user.github_login ?? user.display_name ?? user.id);
  const userInitial = escapeHtml([...(user.github_login ?? 'U')][0]!.toUpperCase());
  const avatar =
    user.avatar_url && /^https:\/\/avatars\.githubusercontent\.com\//.test(user.avatar_url)
      ? `<img src="${escapeHtml(user.avatar_url)}" alt="">`
      : userInitial;
  const body = `<div class="card">
  <div class="pair"><div class="app" aria-hidden="true">${initial}</div><div class="dots" aria-hidden="true"><i></i><i></i><i></i></div><div class="mg">${LOGO_SVG}</div></div>
  <h1>${t.heading(name)}</h1>
  <p class="sub">${t.sub}</p>
  <div class="who"><div class="avatar">${avatar}</div><div><small>${t.signedIn}</small><b>@${login}</b></div></div>
  <div class="cols"><div><h2>${t.can}</h2>
  <ul>${t.canItems.map((i) => `<li>${check}<span>${i}</span></li>`).join('')}</ul></div>
  <div><h2>${t.cannot}</h2>
  <ul>${t.cannotItems.map((i) => `<li>${cross}<span>${i}</span></li>`).join('')}</ul></div></div>
  <div class="note">${t.redirect} <span class="host">${escapeHtml(details.redirectHost)}</span>${details.clientDomain ? `<br>${t.verified(escapeHtml(details.clientDomain))}` : ''}</div>
  ${details.clientDomain ? '' : `<div class="warn">${warn}<span>${t.unverified}</span></div>`}
  ${details.redirectIsLoopback ? `<div class="warn">${warn}<span>${t.loopback}</span></div>` : ''}
  <form method="post" action="/authorize">
    <input type="hidden" name="handle" value="${escapeHtml(handle)}">
    <button class="secondary" type="submit" name="decision" value="deny">${t.deny}</button>
    <button class="primary" type="submit" name="decision" value="approve">${t.allow}</button>
  </form>
  <p class="foot">${t.revoke}</p>
</div>`;
  return shell(lang, escapeHtml(t.title(details.clientName || details.clientId)), body, nonce, opts.langHref);
}

export function renderConsentError(lang: Lang, message: string, nonce: string, langHref: string): string {
  const t = T[lang];
  const body = `<div class="card err"><div class="pair"><div class="mg">${LOGO_SVG}</div></div><h1>${t.errorTitle}</h1><p class="sub">${escapeHtml(message)}</p><a href="/dashboard">${t.errorBack}</a></div>`;
  return shell(lang, t.errorTitle, body, nonce, langHref);
}

export function pickLang(url: URL, cookieLang: string | undefined, acceptLanguage: string | undefined): Lang {
  const q = url.searchParams.get('ui_lang');
  if (q === 'en' || q === 'zh') return q;
  if (cookieLang === 'en' || cookieLang === 'zh') return cookieLang;
  if (acceptLanguage && /^en\b/i.test(acceptLanguage.trim())) return 'en';
  return 'zh';
}
