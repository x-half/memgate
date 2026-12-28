/**
 * Server-rendered pages for memgate-cli sign-in: /cli/authorize (loopback), /device (device
 * code), /cli/done. No JavaScript; every reported string is escaped. Same visual language as the
 * OAuth consent page and the console (paper/ink neutrals, one vermilion accent, IBM Plex).
 */
import type { UserRow } from '../repo';
import { escapeHtml, LOGO_SVG, shell, type Lang } from '../console/consent';

const svg = (d: string, color: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TERMINAL = svg('<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>', '#1C1B19', 18);
const WARN = svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>', '#7A4A0C');
const CHECK = svg('<path d="M20 6 9 17l-5-5"/>', '#2D6A3E', 20);
const CROSS = svg('<path d="M18 6 6 18M6 6l12 12"/>', '#6B675F', 20);
const ALERT = svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>', '#A32D17', 20);

const CSS = `
.facts{margin-top:20px;border-top:1px solid #E3E0D8}
.fact{display:grid;grid-template-columns:96px 1fr;gap:12px;align-items:baseline;padding:10px 0;border-bottom:1px solid #E3E0D8;font-size:14px;line-height:1.6}
.fact dt{color:#6B675F;font-size:13px}
.cmd{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;font-size:.9em;background:rgba(28,27,25,.06);border-radius:4px;padding:1px 5px;white-space:nowrap}
.fact dd{color:#1C1B19;min-width:0;word-break:break-word}
.fact .mono{font-size:13px}
.acct{display:flex;align-items:center;gap:8px}
.acct .avatar{width:22px;height:22px;font-size:11px}
.terminal{width:36px;height:36px;border-radius:8px;background:#EFEDE8;border:1px solid #E3E0D8;display:flex;align-items:center;justify-content:center}
.code{display:inline-block;margin-top:8px;font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;font-weight:500;font-size:26px;letter-spacing:.12em;color:#1C1B19;background:#F7F6F3;border:1px solid #E3E0D8;border-radius:6px;padding:6px 14px;font-variant-numeric:tabular-nums}
.codewrap{margin-top:20px}
.codewrap p{font-size:13px;color:#6B675F;line-height:1.6}
label.field{display:block;margin-top:24px;font-size:13px;font-weight:500;color:#1C1B19}
.input{display:block;width:100%;margin-top:8px;height:48px;padding:0 14px;border:1px solid #CFCBC2;border-radius:6px;background:#fff;color:#1C1B19;font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;font-size:20px;letter-spacing:.12em;text-transform:uppercase}
.input::placeholder{color:#A5A198;letter-spacing:.12em}
.input:focus{outline:none;border-color:#1C1B19;box-shadow:0 0 0 1px #1C1B19}
.hint{margin-top:8px;font-size:13px;color:#6B675F;line-height:1.6}
.error{display:flex;gap:8px;margin-top:16px;font-size:13px;line-height:1.6;color:#A32D17;background:#FBEDEA;padding:10px 12px;border-radius:8px}
.error svg{flex:none;margin-top:1px;width:16px;height:16px}
form.stack{display:block;margin-top:0}
form.stack .actions{display:flex;justify-content:flex-end;margin-top:16px}
.status{display:flex;align-items:center;gap:10px}
.after-status{margin-top:20px}
.status .ico{width:36px;height:36px;border-radius:8px;border:1px solid #E3E0D8;display:flex;align-items:center;justify-content:center;flex:none}
.status .ico.ok{background:#EEF4EF;border-color:#CFE0D3}
.status .ico.bad{background:#FBEDEA;border-color:#F0D0C8}
.steps{margin-top:20px;border-top:1px solid #E3E0D8}
.steps li{font-size:14px}
.steps .n{flex:none;width:20px;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:13px;color:#6B675F;font-variant-numeric:tabular-nums;margin-top:1px}
.links{display:flex;gap:8px;flex-wrap:wrap;margin-top:24px}
.links a{display:inline-flex;height:36px;align-items:center;padding:0 14px;border-radius:6px;font-size:14px;font-weight:500;text-decoration:none}
.links a.primary{background:#1C1B19;color:#fff}
.links a.primary:hover{background:#33312D}
.links a.secondary{background:#fff;color:#1C1B19;border:1px solid #CFCBC2}
.links a.secondary:hover{background:#EAE7E0}
@media (max-width:520px){.fact{grid-template-columns:76px 1fr;gap:8px}.code{font-size:22px}form.stack .actions button{width:100%;height:44px}}
`;

const T = {
  zh: {
    authTitle: '授权终端登录 · MemGate',
    authHeading: '授权 memgate-cli 登录',
    authSub: '授权后，这台电脑上的终端会拿到一个访问令牌并保存在本机，之后你的 AI 工具就能直接连上你的记忆，不用复制粘贴令牌。',
    device: '设备',
    client: '请求方',
    returnTo: '返回到',
    returnLocal: (p: string) => `本机 127.0.0.1:${p}`,
    account: '账号',
    tokenName: '令牌名称',
    warnLoopback: '只有在你刚刚在终端运行了 <code class="cmd">memgate-cli login</code> 或 <code class="cmd">setup</code> 时才授权。如果不是你发起的，点「取消」。',
    approve: '授权',
    deny: '取消',
    foot: '令牌可以随时在「访问令牌」页面撤销，撤销后这台电脑立即断开。',
    deviceTitle: '输入设备代码 · MemGate',
    deviceHeading: '连接一台终端',
    deviceSub: '在终端运行 <code class="cmd">memgate-cli login --device</code> 后，会显示一个 8 位代码，把它输入到下面。',
    codeLabel: '设备代码',
    codeHint: '不区分大小写，短横线可省略。代码 10 分钟内有效。',
    next: '继续',
    badCode: '代码无效或已过期。请在终端重新运行 <code class="cmd">memgate-cli login --device</code>，再输入新的代码。',
    tooMany: '尝试次数过多，请 10 分钟后再试。',
    confirmHeading: '确认是你的终端',
    confirmSub: '核对下面的代码和终端里显示的一致，再点授权。',
    shownCode: '终端显示的代码',
    warnDevice: '不要输入别人发给你的代码：授权后，对方的终端就能读写你的记忆。',
    okTitle: '已登录',
    okHeading: '终端已登录，可以关闭这个页面',
    okSub: '回到终端，接下来的步骤会自动完成。',
    deviceOkSub: '终端会在几秒内收到令牌并自动继续。这个页面可以关闭。',
    deniedTitle: '已取消',
    deniedHeading: '已取消授权',
    deniedSub: '终端里不会保存任何凭据。如果是误操作，在终端重新运行 <code class="cmd">memgate-cli login</code>。',
    errorTitle: '登录没有完成',
    errorHeading: '终端登录没有完成',
    errorSub: '代码已过期或已被使用。在终端重新运行 <code class="cmd">memgate-cli login</code> 即可。',
    openConsole: '打开控制台',
    tokensPage: '访问令牌',
  },
  en: {
    authTitle: 'Authorize terminal sign-in · MemGate',
    authHeading: 'Authorize memgate-cli to sign in',
    authSub: 'The terminal on this computer receives an access token and keeps it locally, so your AI tools can reach your memory without pasting a token.',
    device: 'Device',
    client: 'Requested by',
    returnTo: 'Returns to',
    returnLocal: (p: string) => `this computer, 127.0.0.1:${p}`,
    account: 'Account',
    tokenName: 'Token name',
    warnLoopback: 'Authorize only if you just ran <code class="cmd">memgate-cli login</code> or <code class="cmd">setup</code> in a terminal. If you did not, choose Cancel.',
    approve: 'Authorize',
    deny: 'Cancel',
    foot: 'You can revoke the token on the Tokens page at any time; this computer is disconnected at once.',
    deviceTitle: 'Enter device code · MemGate',
    deviceHeading: 'Connect a terminal',
    deviceSub: '<code class="cmd">memgate-cli login --device</code> shows an 8-character code in your terminal. Enter it below.',
    codeLabel: 'Device code',
    codeHint: 'Not case-sensitive; the dash is optional. Codes expire after 10 minutes.',
    next: 'Continue',
    badCode: 'This code is invalid or has expired. Run <code class="cmd">memgate-cli login --device</code> again and enter the new code.',
    tooMany: 'Too many attempts. Try again in 10 minutes.',
    confirmHeading: 'Confirm it is your terminal',
    confirmSub: 'Check that the code below matches the one in your terminal exactly, then authorize.',
    shownCode: 'Code shown in your terminal',
    warnDevice: 'Never enter a code someone sent you: once authorized, their terminal can read and write your memory.',
    okTitle: 'Signed in',
    okHeading: 'Your terminal is signed in. You can close this page.',
    okSub: 'Go back to the terminal; the remaining steps finish on their own.',
    deviceOkSub: 'The terminal receives its token within a few seconds and carries on. You can close this page.',
    deniedTitle: 'Cancelled',
    deniedHeading: 'Sign-in cancelled',
    deniedSub: 'No credentials were saved in the terminal. If that was a mistake, run <code class="cmd">memgate-cli login</code> again.',
    errorTitle: 'Sign-in not completed',
    errorHeading: 'The terminal sign-in did not complete',
    errorSub: 'The code expired or was already used. Run <code class="cmd">memgate-cli login</code> again in your terminal.',
    openConsole: 'Open console',
    tokensPage: 'Tokens',
  },
} as const;

function avatar(user: UserRow) {
  const initial = escapeHtml([...(user.github_login ?? 'U')][0]!.toUpperCase());
  return user.avatar_url && /^https:\/\/avatars\.githubusercontent\.com\//.test(user.avatar_url) ? `<img src="${escapeHtml(user.avatar_url)}" alt="">` : initial;
}

const account = (user: UserRow) =>
  `<span class="acct"><span class="avatar">${avatar(user)}</span><span>@${escapeHtml(user.github_login ?? user.display_name ?? user.id)}</span></span>`;

const pair = `<div class="pair"><div class="terminal" aria-hidden="true">${TERMINAL}</div><div class="dots" aria-hidden="true"><i></i><i></i><i></i></div><div class="mg">${LOGO_SVG}</div></div>`;

export const cliTokenName = (device: string) => [...`CLI · ${device}`].slice(0, 48).join('');

export function renderCliAuthorize(o: {
  lang: Lang;
  user: UserRow;
  device: string;
  client: string;
  port: number;
  state: string;
  challenge: string;
  csrf: string;
  nonce: string;
  langHref: string;
}): string {
  const t = T[o.lang];
  const body = `<div class="card">
  ${pair}
  <h1>${t.authHeading}</h1>
  <p class="sub">${t.authSub}</p>
  <dl class="facts">
    <div class="fact"><dt>${t.device}</dt><dd class="mono">${escapeHtml(o.device)}</dd></div>
    <div class="fact"><dt>${t.client}</dt><dd class="mono">${escapeHtml(o.client)}</dd></div>
    <div class="fact"><dt>${t.returnTo}</dt><dd>${escapeHtml(t.returnLocal(String(o.port)))}</dd></div>
    <div class="fact"><dt>${t.tokenName}</dt><dd>${escapeHtml(cliTokenName(o.device))}</dd></div>
    <div class="fact"><dt>${t.account}</dt><dd>${account(o.user)}</dd></div>
  </dl>
  <div class="warn">${WARN}<span>${t.warnLoopback}</span></div>
  <form method="post" action="/cli/authorize">
    <input type="hidden" name="csrf" value="${escapeHtml(o.csrf)}">
    <input type="hidden" name="port" value="${o.port}">
    <input type="hidden" name="state" value="${escapeHtml(o.state)}">
    <input type="hidden" name="code_challenge" value="${escapeHtml(o.challenge)}">
    <input type="hidden" name="device" value="${escapeHtml(o.device)}">
    <input type="hidden" name="client" value="${escapeHtml(o.client)}">
    <button class="secondary" type="submit" name="decision" value="deny">${t.deny}</button>
    <button class="primary" type="submit" name="decision" value="approve">${t.approve}</button>
  </form>
  <p class="foot">${t.foot}</p>
</div>`;
  return shell(o.lang, t.authTitle, body, o.nonce, o.langHref, CSS);
}

export function renderDeviceEntry(o: { lang: Lang; user: UserRow; nonce: string; langHref: string; error?: 'bad' | 'limit'; value?: string }): string {
  const t = T[o.lang];
  const err = o.error ? `<div class="error" role="alert">${ALERT}<span>${o.error === 'limit' ? t.tooMany : t.badCode}</span></div>` : '';
  const body = `<div class="card">
  ${pair}
  <h1>${t.deviceHeading}</h1>
  <p class="sub">${t.deviceSub}</p>
  ${err}
  <form class="stack" method="get" action="/device">
    <label class="field" for="code">${t.codeLabel}</label>
    <input class="input" id="code" name="code" value="${escapeHtml(o.value ?? '')}" placeholder="XXXX-XXXX" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" required autofocus>
    <p class="hint">${t.codeHint}</p>
    <div class="actions"><button class="primary" type="submit">${t.next}</button></div>
  </form>
  <dl class="facts"><div class="fact"><dt>${t.account}</dt><dd>${account(o.user)}</dd></div></dl>
</div>`;
  return shell(o.lang, t.deviceTitle, body, o.nonce, o.langHref, CSS);
}

export function renderDeviceConfirm(o: { lang: Lang; user: UserRow; userCode: string; device: string; client: string; csrf: string; nonce: string; langHref: string }): string {
  const t = T[o.lang];
  const body = `<div class="card">
  ${pair}
  <h1>${t.confirmHeading}</h1>
  <p class="sub">${t.confirmSub}</p>
  <div class="codewrap"><p>${t.shownCode}</p><span class="code">${escapeHtml(o.userCode)}</span></div>
  <dl class="facts">
    <div class="fact"><dt>${t.device}</dt><dd class="mono">${escapeHtml(o.device)}</dd></div>
    <div class="fact"><dt>${t.client}</dt><dd class="mono">${escapeHtml(o.client)}</dd></div>
    <div class="fact"><dt>${t.tokenName}</dt><dd>${escapeHtml(cliTokenName(o.device))}</dd></div>
    <div class="fact"><dt>${t.account}</dt><dd>${account(o.user)}</dd></div>
  </dl>
  <div class="warn">${WARN}<span>${t.warnDevice}</span></div>
  <form method="post" action="/device">
    <input type="hidden" name="csrf" value="${escapeHtml(o.csrf)}">
    <input type="hidden" name="code" value="${escapeHtml(o.userCode)}">
    <button class="secondary" type="submit" name="decision" value="deny">${t.deny}</button>
    <button class="primary" type="submit" name="decision" value="approve">${t.approve}</button>
  </form>
  <p class="foot">${t.foot}</p>
</div>`;
  return shell(o.lang, t.deviceTitle, body, o.nonce, o.langHref, CSS);
}

export type DoneStatus = 'ok' | 'device_ok' | 'denied' | 'error';

export function renderCliDone(o: { lang: Lang; status: DoneStatus; nonce: string; langHref: string; signedIn: boolean }): string {
  const t = T[o.lang];
  const ok = o.status === 'ok' || o.status === 'device_ok';
  const [title, heading, sub, ico] = ok
    ? [t.okTitle, t.okHeading, o.status === 'ok' ? t.okSub : t.deviceOkSub, `<div class="ico ok">${CHECK}</div>`]
    : o.status === 'denied'
      ? [t.deniedTitle, t.deniedHeading, t.deniedSub, `<div class="ico">${CROSS}</div>`]
      : [t.errorTitle, t.errorHeading, t.errorSub, `<div class="ico bad">${ALERT}</div>`];
  const links = o.signedIn
    ? `<div class="links"><a class="secondary" href="/tokens">${t.tokensPage}</a><a class="secondary" href="/dashboard">${t.openConsole}</a></div>`
    : `<div class="links"><a class="secondary" href="/">${t.openConsole}</a></div>`;
  const body = `<div class="card"><div class="status">${ico}</div><h1 class="after-status">${heading}</h1><p class="sub">${sub}</p>${links}</div>`;
  return shell(o.lang, title, body, o.nonce, o.langHref, CSS);
}
