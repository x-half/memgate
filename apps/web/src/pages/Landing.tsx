import { useEffect, useState, type ReactNode } from 'react';
import { GitHubMark, Icon, Logo, type IconName } from '../components/Icon';
import { ConnectGuide, LangToggle } from '../components/ui';
import { useI18n } from '../i18n';
import { cx, Link, mcpUrl, useApp } from '../lib';

export function PublicHeader() {
  const { t } = useI18n();
  const { user, config } = useApp();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={cx('glass sticky top-0 z-40 border-b transition-colors duration-300', scrolled ? 'border-hairline' : 'border-transparent')}>
      <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-6 px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
          <Logo size={26} />
          MemGate
        </Link>
        <nav className="hidden items-center gap-6 text-[13px] text-ink-2 md:flex">
          <a href="#how" className="transition-colors hover:text-ink">{t.nav.how}</a>
          <a href="#features" className="transition-colors hover:text-ink">{t.nav.features}</a>
          <a href="#connect" className="transition-colors hover:text-ink">{t.nav.connect}</a>
          <a href="#privacy" className="transition-colors hover:text-ink">{t.nav.privacy}</a>
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <a href={config?.repoUrl ?? 'https://github.com/x-half/memgate'} className="hidden h-8 w-8 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-black/[0.05] hover:text-ink sm:flex" aria-label="GitHub" target="_blank" rel="noreferrer">
            <GitHubMark size={18} />
          </a>
          <LangToggle />
          <Link href={user ? '/dashboard' : '/login'} className="btn btn-primary btn-sm">
            {user ? t.nav.openConsole : t.nav.signIn}
          </Link>
        </div>
      </div>
    </header>
  );
}

function Section({ id, eyebrow, title, sub, children, className }: { id?: string; eyebrow: string; title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cx('px-5 py-20 sm:px-8 sm:py-28', className)}>
      <div className="mx-auto max-w-[1120px]">
        <div className="mx-auto max-w-[720px] text-center">
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="font-display mt-3 text-[32px] leading-[1.15] font-semibold tracking-[-0.025em] text-balance sm:text-[48px]">
            {title.split('|').map((part) => (
              <span key={part} className="inline-block">
                {part}
              </span>
            ))}
          </h2>
          {sub && <p className="mx-auto mt-5 max-w-[620px] text-[17px] leading-[1.65] text-pretty text-muted sm:text-[19px]">{sub}</p>}
        </div>
        <div className="mt-14 sm:mt-16">{children}</div>
      </div>
    </section>
  );
}

const CLIENTS = ['Claude.ai', 'ChatGPT', 'Cursor', 'Claude Code', 'Codex', 'memgate-cli'];

function FlowDiagram() {
  const { t } = useI18n();
  return (
    <div className="card relative overflow-hidden p-6 sm:p-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_220px_at_50%_0%,rgba(0,113,227,0.06),transparent)]" />
      <div className="relative grid items-center gap-6 md:grid-cols-[1fr_auto_1.05fr_auto_1fr] md:gap-4">
        {/* Clients */}
        <div>
          <p className="mb-3 text-center text-[12px] font-semibold tracking-wide text-faint uppercase md:text-left">{t.how.clients}</p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
            {CLIENTS.map((c, i) => (
              <div key={c} className="animate-fade-up flex h-10 items-center gap-2.5 rounded-xl border border-hairline bg-pearl px-3 text-[14px] font-medium" style={{ animationDelay: `${i * 60}ms` }}>
                <span className={cx('h-1.5 w-1.5 rounded-full', i < 2 ? 'bg-accent' : 'bg-ink/30')} />
                <span className="truncate">{c}</span>
              </div>
            ))}
          </div>
        </div>
        <FlowArrow />
        {/* Gateway */}
        <div className="flex flex-col items-center">
          <div className="relative flex w-full max-w-[260px] flex-col items-center rounded-[22px] border border-accent/20 bg-white px-6 py-7 text-center shadow-[0_18px_40px_-18px_rgba(0,113,227,0.45)]">
            <div className="absolute -inset-px rounded-[22px] bg-[linear-gradient(180deg,rgba(0,113,227,0.08),transparent_60%)]" />
            <div className="relative">
              <Logo size={44} />
            </div>
            <p className="relative mt-3 text-[17px] font-semibold tracking-tight">{t.how.gateway}</p>
            <p className="relative mt-1 font-mono text-[12px] text-muted">/mcp</p>
            <p className="relative mt-3 text-[12.5px] text-muted">{t.how.gatewayDetail}</p>
          </div>
        </div>
        <FlowArrow />
        {/* Store + you */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-1">
          <Node icon="database" title={t.how.store} detail={t.how.storeDetail} />
          <Node icon="eye" title={t.how.you} detail={t.how.youDetail} />
        </div>
      </div>
    </div>
  );
}

function FlowArrow() {
  return (
    <div className="flex justify-center text-accent/70" aria-hidden="true">
      <svg className="hidden md:block" width="64" height="24" viewBox="0 0 64 24" fill="none">
        <path className="flow-line" d="M2 12h54" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="m52 7 6 5-6 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <svg className="md:hidden" width="24" height="40" viewBox="0 0 24 40" fill="none">
        <path className="flow-line" d="M12 2v32" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="m7 30 5 6 5-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Node({ icon, title, detail }: { icon: IconName; title: string; detail: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-hairline bg-pearl p-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
        <Icon name={icon} size={20} />
      </div>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-[12.5px] text-muted">{detail}</p>
      </div>
    </div>
  );
}

const FEATURE_ICONS: IconName[] = ['share', 'pen', 'lock', 'search', 'shield', 'code'];
const PRIVACY_ICONS: IconName[] = ['text', 'key', 'download', 'server'];

export function Landing() {
  const { t } = useI18n();
  const { config, user } = useApp();
  const repo = config?.repoUrl ?? 'https://github.com/x-half/memgate';
  return (
    <div className="min-h-screen">
      <PublicHeader />
      <main>
        {/* Hero */}
        <section className="relative overflow-hidden px-5 pt-16 pb-16 sm:px-8 sm:pt-28 sm:pb-24">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(900px_420px_at_50%_-120px,#ffffff_0%,rgba(255,255,255,0)_70%)]" />
          <div className="relative mx-auto max-w-[920px] text-center">
            <div className="animate-fade-up pill mx-auto">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              {t.hero.eyebrow}
            </div>
            <h1 className="animate-fade-up font-display mt-7 text-[44px] leading-[1.06] font-semibold tracking-[-0.035em] text-balance sm:text-[76px]" style={{ animationDelay: '60ms' }}>
              <span className="block">{t.hero.title1}</span>
              <span className="block bg-[linear-gradient(90deg,#0071e3,#2f8cf0_55%,#0071e3)] bg-clip-text text-transparent">{t.hero.title2}</span>
            </h1>
            <p className="animate-fade-up mx-auto mt-7 max-w-[680px] text-[17px] leading-[1.7] text-pretty text-muted sm:text-[20px]" style={{ animationDelay: '120ms' }}>
              {t.hero.sub}
            </p>
            <div className="animate-fade-up mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row" style={{ animationDelay: '180ms' }}>
              <Link href={user ? '/dashboard' : '/login'} className="btn btn-primary btn-lg w-full sm:w-auto">
                {user ? t.nav.openConsole : t.hero.cta}
                <Icon name="arrowRight" size={18} />
              </Link>
              <a href={repo} target="_blank" rel="noreferrer" className="btn btn-secondary btn-lg w-full sm:w-auto">
                <GitHubMark size={18} />
                {t.hero.secondary}
              </a>
            </div>
            <p className="animate-fade-up mt-6 text-[13px] text-faint" style={{ animationDelay: '240ms' }}>
              {t.hero.note}
            </p>
          </div>
          <div className="animate-fade-up relative mx-auto mt-16 max-w-[1040px] sm:mt-20" style={{ animationDelay: '300ms' }}>
            <FlowDiagram />
          </div>
        </section>

        {/* How */}
        <Section id="how" eyebrow={t.how.eyebrow} title={t.how.title} sub={t.how.sub} className="bg-white">
          <ol className="grid gap-4 md:grid-cols-3">
            {t.how.steps.map((s, i) => (
              <li key={s.t} className="rounded-[var(--radius-card)] border border-hairline bg-pearl p-7">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-white">{i + 1}</span>
                <h3 className="mt-5 text-[19px] font-semibold tracking-tight">{s.t}</h3>
                <p className="mt-2 text-[15px] leading-[1.65] text-muted">{s.d}</p>
              </li>
            ))}
          </ol>
        </Section>

        {/* Features */}
        <Section id="features" eyebrow={t.features.eyebrow} title={t.features.title}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {t.features.items.map((f, i) => (
              <div key={f.t} className="card group p-7 transition-transform duration-300 hover:-translate-y-0.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-[13px] bg-accent-soft text-accent">
                  <Icon name={FEATURE_ICONS[i]!} size={22} />
                </div>
                <h3 className="mt-5 text-[19px] font-semibold tracking-tight">{f.t}</h3>
                <p className="mt-2 text-[15px] leading-[1.65] text-muted">{f.d}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* Connect */}
        <Section id="connect" eyebrow={t.connect.eyebrow} title={t.connect.title} sub={t.connect.sub} className="bg-white">
          <div className="mx-auto max-w-[760px] rounded-[24px] border border-hairline bg-pearl p-5 sm:p-8">
            <ConnectGuide url={mcpUrl(config)} token="mg_sk_…" />
          </div>
        </Section>

        {/* Privacy */}
        <Section id="privacy" eyebrow={t.privacy.eyebrow} title={t.privacy.title}>
          <div className="grid gap-4 sm:grid-cols-2">
            {t.privacy.items.map((p, i) => (
              <div key={p.t} className="flex gap-4 rounded-[var(--radius-card)] border border-hairline bg-white p-6 sm:p-7">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ivory text-ink">
                  <Icon name={PRIVACY_ICONS[i]!} size={20} />
                </div>
                <div>
                  <h3 className="text-[17px] font-semibold tracking-tight">{p.t}</h3>
                  <p className="mt-1.5 text-[15px] leading-[1.65] text-muted">{p.d}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="mx-auto mt-8 max-w-[760px] text-center text-[13px] leading-[1.7] text-faint">{t.privacy.honest}</p>
        </Section>
      </main>

      <footer className="border-t border-hairline bg-white px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Logo size={24} />
            <div>
              <p className="text-[14px] font-semibold">MemGate</p>
              <p className="text-[12.5px] text-faint">{t.footer.made}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-muted">
            <a href={repo} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink">
              <GitHubMark size={15} /> GitHub
            </a>
            <a href={`${repo}#self-hosting`} target="_blank" rel="noreferrer" className="hover:text-ink">{t.footer.selfHost}</a>
            <span>{t.footer.license}</span>
            <span>v{config?.version ?? '0.1.0'}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
