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

export const LOGO_SVG = `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0071E3"/><path d="M9 23V13.5a7 7 0 0 1 14 0V23" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><path d="M13.5 23v-8.5a2.5 2.5 0 0 1 5 0V23" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".55"/></svg>`;

const check = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#0071E3" opacity=".1"/><path d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="#0071E3" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const cross = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#86868b" opacity=".12"/><path d="M7.2 7.2l5.6 5.6M12.8 7.2l-5.6 5.6" fill="none" stroke="#86868b" stroke-width="1.7" stroke-linecap="round"/></svg>`;
const warn = `<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.8l7.6 13.4H2.4z" fill="none" stroke="#B25000" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 8v3.6" stroke="#B25000" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="14" r=".9" fill="#B25000"/></svg>`;

const STYLE = `
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif;
background:radial-gradient(1200px 600px at 50% -200px,#fff 0%,#f5f5f7 70%);color:#1d1d1f;min-height:100vh;display:flex;flex-direction:column;
-webkit-font-smoothing:antialiased;letter-spacing:-.01em}
header{display:flex;align-items:center;justify-content:space-between;height:64px;padding:0 32px;max-width:1120px;width:100%;margin:0 auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:17px;color:#1d1d1f;text-decoration:none;letter-spacing:-.02em}
.brand svg{width:26px;height:26px}
.seg{display:inline-flex;align-items:center;height:32px;padding:2px;border-radius:980px;background:rgba(0,0,0,.045);font-size:13px;font-weight:500}
.seg a{display:flex;align-items:center;justify-content:center;height:28px;min-width:36px;padding:0 8px;border-radius:980px;color:#6e6e73;text-decoration:none}
.seg a:hover{color:#1d1d1f}
.seg a[aria-current]{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.1)}
main{flex:1;display:flex;align-items:flex-start;justify-content:center;padding:24px 20px 56px}
.card{width:100%;max-width:520px;background:rgba(255,255,255,.86);backdrop-filter:saturate(180%) blur(20px);-webkit-backdrop-filter:saturate(180%) blur(20px);
border:1px solid rgba(0,0,0,.06);border-radius:24px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 20px 50px -20px rgba(0,0,0,.12);padding:40px 36px 32px}
.pair{display:flex;align-items:center;justify-content:center;gap:14px;margin-bottom:28px}
.app{width:56px;height:56px;border-radius:14px;background:#f5f5f7;border:1px solid rgba(0,0,0,.06);display:flex;align-items:center;justify-content:center;
font-size:22px;font-weight:600;color:#1d1d1f}
.dots{display:flex;gap:5px}.dots i{width:4px;height:4px;border-radius:50%;background:#c7c7cc;display:block}
.mg{width:56px;height:56px;display:flex;align-items:center;justify-content:center}.mg svg{width:56px;height:56px}
h1{font-size:24px;line-height:1.3;font-weight:600;text-align:center;letter-spacing:-.025em;word-break:break-word}
.hl{color:#0071E3}
.sub{margin-top:10px;font-size:15px;line-height:1.6;color:#6e6e73;text-align:center}
.who{margin:24px 0 0;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;background:#f5f5f7}
.avatar{width:32px;height:32px;border-radius:50%;background:#e8e8ed;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:600;color:#1d1d1f;overflow:hidden;flex:none}
.avatar img{width:100%;height:100%;object-fit:cover}
.who small{display:block;font-size:13px;color:#6e6e73}.who b{font-size:15px;font-weight:500}
h2{font-size:13px;font-weight:600;color:#6e6e73;margin:26px 0 10px}
ul{list-style:none;display:grid;gap:10px}
li{display:flex;gap:10px;align-items:flex-start;font-size:15px;line-height:1.5}
li svg{flex:none;margin-top:2px}
.note{margin-top:22px;font-size:13px;line-height:1.6;color:#6e6e73;padding:12px 14px;border-radius:12px;border:1px solid rgba(0,0,0,.06)}
.note strong{color:#1d1d1f;font-weight:600}
.host{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:13px;color:#1d1d1f;word-break:break-all}
.warn{display:flex;gap:10px;margin-top:12px;font-size:13px;line-height:1.6;color:#8a3d00;background:#fff6ec;border:1px solid #ffe2c2;padding:12px 14px;border-radius:12px}
.warn svg{flex:none;margin-top:2px}
form{display:flex;gap:12px;margin-top:28px}
button{flex:1;height:48px;border-radius:980px;font:inherit;font-size:16px;font-weight:500;cursor:pointer;transition:transform .15s ease,background .2s ease,box-shadow .2s ease;letter-spacing:-.01em}
button:active{transform:scale(.98)}
.primary{background:#0071E3;color:#fff;border:0;box-shadow:0 6px 16px -6px rgba(0,113,227,.55)}
.primary:hover{background:#0077ED}
.secondary{background:#fff;color:#1d1d1f;border:1px solid rgba(0,0,0,.12)}
.secondary:hover{background:#f5f5f7}
button:focus-visible,a:focus-visible{outline:2px solid #0071E3;outline-offset:2px}
.foot{margin-top:18px;text-align:center;font-size:13px;color:#6e6e73}
.err{text-align:center}.err a{display:inline-block;margin-top:24px;color:#0071E3;text-decoration:none;font-size:15px}
:lang(zh-CN) body,:lang(zh-CN) h1,:lang(zh-CN) button{letter-spacing:0}
@media (max-width:480px){.card{padding:32px 22px 26px;border-radius:20px}h1{font-size:21px}header{padding:0 20px}form{flex-direction:column-reverse}form button{flex:none;width:100%}}
`;

/** Two-segment language control, same look as the console's; the other language is a link. */
function langToggle(lang: Lang, otherHref: string, label: string) {
  const seg = (l: Lang, text: string) =>
    l === lang ? `<a aria-current="true" lang="${l === 'zh' ? 'zh-CN' : 'en'}">${text}</a>` : `<a href="${escapeHtml(otherHref)}" lang="${l === 'zh' ? 'zh-CN' : 'en'}">${text}</a>`;
  return `<nav class="seg" aria-label="${label}">${seg('zh', '中')}${seg('en', 'EN')}</nav>`;
}

function shell(lang: Lang, title: string, body: string, nonce: string, langHref: string) {
  const t = T[lang];
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style nonce="${nonce}">${STYLE}</style>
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
  <h2>${t.can}</h2>
  <ul>${t.canItems.map((i) => `<li>${check}<span>${i}</span></li>`).join('')}</ul>
  <h2>${t.cannot}</h2>
  <ul>${t.cannotItems.map((i) => `<li>${cross}<span>${i}</span></li>`).join('')}</ul>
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
