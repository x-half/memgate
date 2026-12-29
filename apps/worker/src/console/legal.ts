/**
 * Public policy pages: /privacy, /terms, /support (server-rendered, no JavaScript, zh + en).
 * They describe the hosted instance at PUBLIC_URL. Keep them in step with what the code stores.
 */
import { escapeHtml, langToggle, LOGO_SVG, STYLE, type Lang } from './consent';

export type LegalPage = 'privacy' | 'terms' | 'support';

const UPDATED = '2026-12-29';
const ISSUES = 'https://github.com/x-half/memgate/issues';
const REPO = 'https://github.com/x-half/memgate';

type Section = { h: string; p?: string[]; li?: string[] };
type Doc = { title: string; lead: string; sections: Section[] };

const a = (href: string, text: string) => `<a href="${escapeHtml(href)}">${text}</a>`;
const code = (s: string) => `<code>${s}</code>`;

function docs(lang: Lang, site: string): Record<LegalPage, Doc> {
  const host = escapeHtml(new URL(site).host);
  const issues = a(ISSUES, 'github.com/x-half/memgate/issues');
  if (lang === 'zh') {
    return {
      privacy: {
        title: '隐私政策',
        lead: `本政策说明 ${host} 上托管的 MemGate 服务（下称“本服务”）收集哪些数据、为什么收集、存放在哪里、保留多久，以及你如何查看、导出和删除它们。本服务由 GitHub 用户 x-half 个人运营，源代码以 MIT 许可公开。`,
        sections: [
          {
            h: '我们存储的数据',
            li: [
              '<strong>账号资料</strong>：你用 GitHub 登录时，GitHub 返回的用户 ID、用户名、显示名称、头像地址和已验证的主邮箱。我们不会获得你的 GitHub 密码，也不保存 GitHub 访问令牌。',
              '<strong>记忆</strong>：你或你授权的 AI 应用保存的内容，包括主题、标题、正文、标签、写入它的 AI 名称、可选的会话标识，以及创建和更新时间。归档的记忆在你删除之前会继续保存。',
              '<strong>访问凭据</strong>：访问令牌只保存其 SHA-256 哈希和前 10 个字符的前缀，明文只在创建时显示一次；OAuth 授权保存应用自报的客户端名称和授权记录。',
              '<strong>审计日志</strong>：每次写入、归档、删除和授权变更的时间、操作类型、执行它的 AI 应用名称，以及相关记忆的主题和标题。',
              '<strong>连接信息</strong>：AI 应用连接时上报的客户端名称和版本、最后使用时间。',
              '<strong>Cookie</strong>：登录会话 Cookie（只保存其哈希）、登录过程中的一次性状态 Cookie、界面语言偏好。不使用广告或跨站追踪 Cookie。',
              '<strong>IP 地址</strong>：仅用于限流（例如登录、客户端注册的频率限制），以计数器形式短暂保存，窗口结束后即失效。Cloudflare 的运行日志会记录请求的 URL、时间、状态码等元数据，最多保留 7 天，用于排查故障。',
              '<strong>网站访问统计</strong>：网站可能使用 Cloudflare Web Analytics 统计页面访问量，它不使用 Cookie，不识别个人。',
            ],
          },
          {
            h: '用途',
            li: [
              '识别你的账号，让你授权的 AI 应用读取和保存你的记忆。',
              '向你展示记忆、令牌、授权和审计日志，方便你核对每一次写入出自哪个 AI。',
              '防止滥用（限流、配额）和排查故障。',
            ],
            p: ['我们不出售、不出租你的数据，不用于广告，不用你的记忆训练任何模型，也不做用户画像。'],
          },
          {
            h: '数据在哪里、谁能接触',
            li: [
              '<strong>Cloudflare</strong>：本服务运行在 Cloudflare Workers 上，数据保存在 Cloudflare D1 和 Workers KV 中（静态加密）。Cloudflare 作为基础设施服务商处理这些数据。',
              '<strong>GitHub</strong>：仅用于登录。我们从 GitHub 接收上面列出的账号资料，不向 GitHub 发送你的记忆。',
              '<strong>你授权的 AI 应用</strong>（例如 ChatGPT、Claude、Cursor、Codex）：只有你明确授权或配置了令牌的应用才能读取和写入你的记忆。它们如何处理读到的内容，适用它们各自的隐私政策。你可以随时撤销授权。',
              '<strong>运营者</strong>：记忆以明文形式存放在数据库中（由 Cloudflare 静态加密），运营者在技术上可以读取。运营者只会在排查你报告的问题、处理滥用或依法要求时访问具体内容。',
            ],
            p: ['除依法必须配合的情形外，我们不会向其他任何第三方披露你的数据。'],
          },
          {
            h: '保留期限',
            li: [
              '记忆：保留到你在控制台删除它或注销账号为止（归档不会删除）。',
              '审计日志：最多保留 180 天，每个账号最多 50,000 条，超出部分按时间从旧到新清理。',
              '登录会话：30 天后过期；AI 连接会话闲置 7 天后清理；已撤销的令牌记录会被逐步清理。',
              '注销账号时，账号、全部记忆、令牌、授权和审计日志会被立即删除。数据库的时间点备份会在 30 天内自然过期。',
            ],
          },
          {
            h: '你的控制权',
            li: [
              '在控制台随时查看、搜索全部记忆，逐条删除。',
              '在控制台导出全部记忆（Markdown 或 JSON）。',
              '在「访问令牌」页面撤销任何令牌或 AI 应用的授权，立即生效。',
              '在控制台永久注销账号。',
              `如有其他请求（例如查询我们持有的数据），请在 ${issues} 提交 issue；涉及隐私的内容请不要写在公开 issue 里，只需说明你需要联系，我们会安排私下沟通。`,
            ],
          },
          {
            h: '敏感信息与未成年人',
            p: [
              '请不要在记忆中保存密码、API 密钥、令牌、身份证号、银行卡号或健康等敏感信息。本服务会拦截常见格式的密钥和证件号，但无法识别全部敏感内容。',
              '本服务不面向 13 岁以下儿童。',
            ],
          },
          {
            h: '变更',
            p: [`本政策如有实质变更，会更新本页日期并在 ${a(REPO, 'GitHub 仓库')} 中记录。`],
          },
        ],
      },
      terms: {
        title: '服务条款',
        lead: `使用 ${host} 上托管的 MemGate 服务，即表示你同意以下条款。本服务由 GitHub 用户 x-half 个人运营；MemGate 的源代码以 MIT 许可公开，你也可以自行部署。`,
        sections: [
          {
            h: '服务内容',
            p: ['MemGate 是一个通过 MCP（Model Context Protocol）为 AI 应用提供长期记忆的网关。你授权的 AI 应用可以读取摘要、搜索、读取、保存和归档你的记忆；你可以在控制台查看、导出和删除它们。托管服务目前免费提供。'],
          },
          {
            h: '账号',
            li: [
              '你需要用 GitHub 账号登录，并对你账号下的活动负责，包括你授权的 AI 应用所做的写入。',
              '请妥善保管访问令牌；怀疑泄露时请立即在控制台撤销。',
            ],
          },
          {
            h: '可接受的使用',
            li: [
              '不得用本服务存储或传播违法内容、恶意软件，或侵犯他人权利的内容。',
              '不得存储密码、密钥、证件号、银行卡号等敏感凭据。',
              '不得攻击、扫描或试图绕过本服务的限流、配额和访问控制，不得访问他人账号的数据。',
            ],
            p: ['违反以上条款时，运营者可以限制或终止相关账号或令牌。'],
          },
          {
            h: '你的内容',
            p: ['记忆的内容归你所有。你授予运营者为提供本服务（存储、检索、向你授权的 AI 应用返回）所必需的处理许可，仅此而已。'],
          },
          {
            h: '限额与可用性',
            p: ['本服务设有存储、写入频率等限额，具体以控制台和文档为准。运营者会尽力保持服务可用，但不承诺任何服务等级。服务可能调整或停止；停止前会在 GitHub 仓库提前公告，并保留导出数据的时间。'],
          },
          {
            h: '免责声明与责任限制',
            p: ['本服务按“现状”提供，不作任何明示或默示的保证。在法律允许的最大范围内，运营者不对因使用或无法使用本服务造成的任何间接、附带或后果性损失负责。AI 应用基于记忆给出的回答由该应用负责，请自行判断。'],
          },
          {
            h: '与第三方的关系',
            p: ['MemGate 是独立项目，与 OpenAI、Anthropic、GitHub、Cloudflare 或任何 AI 应用的提供方均无隶属或背书关系。文中提到的产品名称和商标归其各自所有者。'],
          },
          {
            h: '变更与联系',
            p: [`条款如有变更，会更新本页日期。问题请在 ${issues} 提出。`],
          },
        ],
      },
      support: {
        title: '支持',
        lead: 'MemGate 由 GitHub 用户 x-half 维护。遇到问题、想提建议或需要处理账号数据，都可以通过下面的方式联系。',
        sections: [
          {
            h: '联系方式',
            li: [
              `<strong>GitHub Issues</strong>：${issues}。请写明你使用的 AI 应用、发生了什么、出现的时间；不要在 issue 中贴出令牌或记忆的隐私内容。`,
              '回复为尽力而为，通常在几天内。',
            ],
          },
          {
            h: '常见问题',
            li: [
              `<strong>如何连接 AI 应用？</strong>在支持 MCP 的应用中添加服务器地址 ${code(escapeHtml(site) + '/mcp')}，按提示登录并授权；本地工具可以运行 ${code('npx -y memgate-cli setup')}。详细步骤见 ${a(site + '/agent.md', '接入指南')}。`,
              '<strong>如何撤销某个 AI 的访问？</strong>登录控制台，打开「访问令牌」，撤销对应的令牌或授权，立即生效。',
              '<strong>如何查看某条记忆是谁写的？</strong>每条记忆和审计日志都记录了写入它的 AI 应用名称。',
              '<strong>如何导出或删除数据？</strong>控制台可导出全部记忆（Markdown / JSON），可逐条删除，也可永久注销账号。',
              '<strong>为什么保存失败？</strong>包含密钥、令牌、证件号等敏感信息的内容会被拒绝；超出限额时也会返回说明。',
            ],
          },
          {
            h: '自行部署',
            p: [`MemGate 以 MIT 许可开源，可以部署到你自己的 Cloudflare 账号：${a(REPO, 'github.com/x-half/memgate')}。`],
          },
        ],
      },
    };
  }
  return {
    privacy: {
      title: 'Privacy Policy',
      lead: `This policy explains what the MemGate service hosted at ${host} (the "service") collects, why, where it is kept, for how long, and how you can see, export and delete it. The service is operated by an individual, GitHub user x-half; its source code is public under the MIT license.`,
      sections: [
        {
          h: 'What we store',
          li: [
            '<strong>Account profile</strong>: when you sign in with GitHub, the user ID, username, display name, avatar URL and verified primary email GitHub returns. We never receive your GitHub password and do not keep a GitHub access token.',
            '<strong>Memories</strong>: what you or the AI apps you authorize save: topic, title, content, tags, the name of the AI that wrote it, an optional session identifier, and created/updated times. Archived memories are kept until you delete them.',
            '<strong>Credentials</strong>: access tokens are stored only as a SHA-256 hash plus a 10-character prefix; the full token is shown once, at creation. OAuth authorizations keep the client name the app registered and a grant record.',
            '<strong>Audit log</strong>: the time, action, AI app name, and the related memory’s topic and title for every write, archive, deletion and authorization change.',
            '<strong>Connection details</strong>: the client name and version an AI app reports when it connects, and when it was last used.',
            '<strong>Cookies</strong>: a sign-in session cookie (stored only as a hash), a one-time state cookie during sign-in, and your interface language. No advertising or cross-site tracking cookies.',
            '<strong>IP addresses</strong>: used only for rate limiting (for example sign-in and client registration), held briefly as counters that expire with their window. Cloudflare’s runtime logs record request metadata such as URL, time and status for up to 7 days for troubleshooting.',
            '<strong>Website analytics</strong>: the website may use Cloudflare Web Analytics for page-view counts; it uses no cookies and does not identify individuals.',
          ],
        },
        {
          h: 'How we use it',
          li: [
            'To identify your account and let the AI apps you authorize read and save your memories.',
            'To show you your memories, tokens, authorizations and audit log, so you can see which AI wrote what.',
            'To prevent abuse (rate limits, quotas) and to fix problems.',
          ],
          p: ['We do not sell or rent your data, use it for advertising, train any model on your memories, or build profiles of you.'],
        },
        {
          h: 'Where it lives and who can access it',
          li: [
            '<strong>Cloudflare</strong>: the service runs on Cloudflare Workers and stores data in Cloudflare D1 and Workers KV (encrypted at rest). Cloudflare processes it as our infrastructure provider.',
            '<strong>GitHub</strong>: sign-in only. We receive the profile listed above from GitHub and send it none of your memories.',
            '<strong>AI apps you authorize</strong> (for example ChatGPT, Claude, Cursor, Codex): only apps you explicitly authorize, or configure with a token, can read and write your memories. What they do with what they read is governed by their own privacy policies. You can revoke access at any time.',
            '<strong>The operator</strong>: memories are stored as plaintext in the database (encrypted at rest by Cloudflare), so the operator can technically read them. The operator looks at specific content only to investigate a problem you report, to handle abuse, or when legally required.',
          ],
          p: ['We disclose your data to no other third party, except where the law requires it.'],
        },
        {
          h: 'How long we keep it',
          li: [
            'Memories: until you delete them in the console or delete your account (archiving does not delete).',
            'Audit log: at most 180 days and 50,000 entries per account, oldest removed first.',
            'Sign-in sessions expire after 30 days; idle AI connection sessions are removed after 7 days; revoked token records are pruned over time.',
            'Deleting your account immediately deletes the account, all memories, tokens, authorizations and audit log. Database point-in-time backups age out within 30 days.',
          ],
        },
        {
          h: 'Your controls',
          li: [
            'View, search and delete individual memories in the console at any time.',
            'Export all memories from the console (Markdown or JSON).',
            'Revoke any token or AI app authorization on the Tokens page; it takes effect immediately.',
            'Permanently delete your account in the console.',
            `For any other request (for example what data we hold about you), open an issue at ${issues}. Do not put private details in a public issue; just say you need to get in touch and we will arrange a private channel.`,
          ],
        },
        {
          h: 'Sensitive data and children',
          p: [
            'Do not store passwords, API keys, tokens, government ID numbers, card numbers, health information or other sensitive data as memories. The service rejects common key and ID formats but cannot recognize everything.',
            'The service is not directed to children under 13.',
          ],
        },
        {
          h: 'Changes',
          p: [`If this policy changes materially, the date on this page is updated and the change is recorded in the ${a(REPO, 'GitHub repository')}.`],
        },
      ],
    },
    terms: {
      title: 'Terms of Service',
      lead: `By using the MemGate service hosted at ${host} you agree to these terms. The service is operated by an individual, GitHub user x-half. MemGate’s source code is public under the MIT license, and you may run your own instance instead.`,
      sections: [
        {
          h: 'The service',
          p: ['MemGate is a gateway that gives AI apps long-term memory over MCP (Model Context Protocol). AI apps you authorize can get a brief, search, read, save and archive your memories; you can view, export and delete them in the console. The hosted service is currently free.'],
        },
        {
          h: 'Your account',
          li: [
            'You sign in with a GitHub account and are responsible for activity under it, including writes made by the AI apps you authorize.',
            'Keep access tokens safe, and revoke any token you suspect has leaked.',
          ],
        },
        {
          h: 'Acceptable use',
          li: [
            'Do not use the service to store or distribute illegal content, malware, or content that infringes the rights of others.',
            'Do not store passwords, keys, government ID numbers, card numbers or similar credentials.',
            'Do not attack, scan or try to bypass rate limits, quotas or access controls, or try to access other accounts’ data.',
          ],
          p: ['The operator may restrict or terminate accounts or tokens that break these rules.'],
        },
        {
          h: 'Your content',
          p: ['Your memories belong to you. You give the operator only the permission needed to run the service: to store and search them and return them to the AI apps you authorize.'],
        },
        {
          h: 'Limits and availability',
          p: ['The service has limits on storage, write rates and similar, as described in the console and documentation. The operator tries to keep it available but offers no service level. The service may change or end; before it ends, notice will be posted in the GitHub repository with time to export your data.'],
        },
        {
          h: 'Disclaimer and limitation of liability',
          p: ['The service is provided "as is", without warranties of any kind. To the maximum extent permitted by law, the operator is not liable for indirect, incidental or consequential damages arising from use of, or inability to use, the service. Answers an AI app gives based on your memories are that app’s responsibility.'],
        },
        {
          h: 'No affiliation',
          p: ['MemGate is an independent project. It is not affiliated with or endorsed by OpenAI, Anthropic, GitHub, Cloudflare or any AI app provider. Product names and trademarks belong to their owners.'],
        },
        {
          h: 'Changes and contact',
          p: [`If these terms change, the date on this page is updated. Questions go to ${issues}.`],
        },
      ],
    },
    support: {
      title: 'Support',
      lead: 'MemGate is maintained by GitHub user x-half. For problems, suggestions or requests about your account data, reach us as described below.',
      sections: [
        {
          h: 'Contact',
          li: [
            `<strong>GitHub Issues</strong>: ${issues}. Say which AI app you use, what happened and when. Do not paste tokens or private memory content into an issue.`,
            'Replies are best effort, usually within a few days.',
          ],
        },
        {
          h: 'Common questions',
          li: [
            `<strong>How do I connect an AI app?</strong> Add the server URL ${code(escapeHtml(site) + '/mcp')} in an app that supports MCP, then sign in and approve. For local tools, run ${code('npx -y memgate-cli setup')}. See the ${a(site + '/agent.md', 'setup guide')}.`,
            '<strong>How do I revoke an AI’s access?</strong> Sign in to the console, open Tokens and revoke the token or authorization. It takes effect immediately.',
            '<strong>How do I see which AI wrote a memory?</strong> Every memory and audit entry records the name of the AI app that wrote it.',
            '<strong>How do I export or delete my data?</strong> The console exports all memories (Markdown / JSON), deletes single memories, and deletes your whole account.',
            '<strong>Why was a save refused?</strong> Content containing keys, tokens, ID numbers or similar is rejected, and writes over a limit return an explanation.',
          ],
        },
        {
          h: 'Self-hosting',
          p: [`MemGate is open source under the MIT license and can run on your own Cloudflare account: ${a(REPO, 'github.com/x-half/memgate')}.`],
        },
      ],
    },
  };
}

const NAV = {
  zh: { privacy: '隐私政策', terms: '服务条款', support: '支持', home: '首页', updated: '更新于', lang: '语言', license: 'MIT 开源许可', operator: '运营者：x-half' },
  en: { privacy: 'Privacy', terms: 'Terms', support: 'Support', home: 'Home', updated: 'Last updated', lang: 'Language', license: 'MIT licensed', operator: 'Operated by x-half' },
} as const;

const DOC_CSS = `
main{display:block;padding:24px 32px 64px;max-width:1200px;width:100%;margin:0 auto}
article{max-width:720px}
.doc h1{font-size:30px;line-height:1.3;font-weight:600;letter-spacing:-.01em}
.doc .date{margin-top:8px;font-size:13px;color:#6B675F}
.doc .lead{margin-top:20px;font-size:16px;line-height:1.75;color:#1C1B19}
.doc section{margin-top:36px}
.doc h2{font-size:17px;font-weight:600;padding:0 0 10px;border-bottom:1px solid #E3E0D8;color:#1C1B19}
.doc p{margin-top:12px;font-size:15px;line-height:1.75;color:#45423C}
.doc ul{list-style:none;margin-top:4px}
.doc li{display:block;position:relative;padding:10px 0 10px 18px;font-size:15px;line-height:1.75;color:#45423C;border-bottom:1px solid #EEEBE4}
.doc li::before{content:"";position:absolute;left:2px;top:21px;width:6px;height:6px;border-radius:1px;background:#C23B1E}
.doc li strong{color:#1C1B19;font-weight:600}
.doc a{color:#1C1B19;text-decoration:underline;text-decoration-color:#C23B1E;text-underline-offset:3px;word-break:break-word}
.doc a:hover{color:#C23B1E}
.doc code{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:13px;background:#EFEDE8;border-radius:4px;padding:1px 5px;word-break:break-all}
.tabs{display:flex;gap:20px;margin-bottom:28px;font-size:14px;border-bottom:1px solid #E3E0D8}
.tabs a{padding:10px 0;color:#6B675F;text-decoration:none;border-bottom:2px solid transparent;margin-bottom:-1px}
.tabs a:hover{color:#1C1B19}
.tabs a[aria-current]{color:#1C1B19;border-bottom-color:#C23B1E;font-weight:500}
footer{border-top:1px solid #E3E0D8;padding:24px 0;font-size:13px;color:#6B675F}
footer div{max-width:1200px;margin:0 auto;padding:0 32px;display:flex;flex-wrap:wrap;gap:8px 20px}
footer a{color:#6B675F;text-decoration:none}footer a:hover{color:#1C1B19}
@media (max-width:520px){main{padding:16px 20px 48px}.doc h1{font-size:25px}.doc .lead{font-size:15px}footer div{padding:0 20px}.tabs{gap:16px}}
`;

export function renderLegal(page: LegalPage, lang: Lang, site: string, nonce: string, langHref: string): string {
  const d = docs(lang, site)[page];
  const n = NAV[lang];
  const tab = (p: LegalPage) => `<a href="/${p}"${p === page ? ' aria-current="page"' : ''}>${n[p]}</a>`;
  const sections = d.sections
    .map(
      (s) =>
        `<section><h2>${s.h}</h2>${s.li ? `<ul>${s.li.map((i) => `<li>${i}</li>`).join('')}</ul>` : ''}${(s.p ?? []).map((p) => `<p>${p}</p>`).join('')}</section>`,
    )
    .join('');
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${d.title} · MemGate</title>
<meta name="description" content="${escapeHtml(d.lead.replace(/<[^>]+>/g, '').slice(0, 160))}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style nonce="${nonce}">${STYLE}${DOC_CSS}</style>
</head>
<body>
<header><a class="brand" href="/">${LOGO_SVG}<span>MemGate</span></a>${langToggle(lang, langHref, n.lang)}</header>
<main><nav class="tabs" aria-label="MemGate">${tab('privacy')}${tab('terms')}${tab('support')}</nav>
<article class="doc"><h1>${d.title}</h1><p class="date">${n.updated} ${UPDATED}</p><p class="lead">${d.lead}</p>${sections}</article></main>
<footer><div><a href="/">MemGate</a><a href="/privacy">${n.privacy}</a><a href="/terms">${n.terms}</a><a href="/support">${n.support}</a><a href="${REPO}">GitHub</a><span>${n.license}</span><span>${n.operator}</span></div></footer>
</body>
</html>`;
}
