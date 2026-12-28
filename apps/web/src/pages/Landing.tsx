import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GitHubMark, Icon, Logo, type IconName } from '../components/Icon';
import { ConnectGuide, LangToggle } from '../components/ui';
import { useI18n } from '../i18n';
import { cx, Link, mcpUrl, repoUrl, selfHostUrl, signInOpen, useApp } from '../lib';

/** Primary call to action: open the console, sign in, or (when this site has no sign-in) self-host. */
function useCta() {
  const { t } = useI18n();
  const { user, config } = useApp();
  const open = signInOpen(config);
  if (user) return { kind: 'console' as const, href: '/dashboard', label: t.nav.openConsole };
  if (open === false) return { kind: 'selfhost' as const, href: selfHostUrl(config), label: t.hero.selfHost };
  return { kind: 'login' as const, href: '/login', label: t.nav.signIn };
}

function MobileNav() {
  const { t } = useI18n();
  const { config } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', on);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', on);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const links = [
    ['#how', t.nav.how],
    ['#features', t.nav.features],
    ['#connect', t.nav.connect],
    ['#privacy', t.nav.privacy],
  ] as const;
  return (
    <div className="relative md:hidden" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-black/[0.05]"
        aria-label={t.common.more}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Icon name="menu" size={18} />
      </button>
      {open && (
        <div role="menu" className="animate-scale-in absolute right-0 mt-2 w-52 origin-top-right rounded-2xl border border-hairline bg-white/95 p-1.5 backdrop-blur" style={{ boxShadow: 'var(--shadow-lift)' }}>
          {links.map(([href, label]) => (
            <a key={href} role="menuitem" href={href} onClick={() => setOpen(false)} className="flex rounded-xl px-3 py-2.5 text-[15px] hover:bg-ivory">
              {label}
            </a>
          ))}
          <div className="my-1 h-px bg-hairline" />
          <a role="menuitem" href={repoUrl(config)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-[15px] hover:bg-ivory">
            <GitHubMark size={16} /> GitHub
          </a>
        </div>
      )}
    </div>
  );
}

export function PublicHeader() {
  const { t } = useI18n();
  const { config } = useApp();
  const cta = useCta();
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
          <a href={repoUrl(config)} className="hidden h-8 w-8 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-black/[0.05] hover:text-ink md:flex" aria-label="GitHub" target="_blank" rel="noreferrer">
            <GitHubMark size={18} />
          </a>
          <LangToggle />
          {/* No sign-in on this deployment: the hero offers self-hosting instead of a dead-end button. */}
          {cta.kind !== 'selfhost' && (
            <Link href={cta.href} className="btn btn-primary btn-sm">
              {cta.label}
            </Link>
          )}
          <MobileNav />
        </div>
      </div>
    </header>
  );
}

function Title({ text }: { text: string }) {
  const { lang } = useI18n();
  const parts = text.split('|');
  return (
    <>
      {parts.map((part, i) => (
        <span key={part}>
          {i > 0 && lang === 'en' ? ' ' : ''}
          <span className="inline-block">{part}</span>
        </span>
      ))}
    </>
  );
}

function Section({ id, eyebrow, title, sub, children, className }: { id?: string; eyebrow: string; title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cx('px-5 py-20 sm:px-8 sm:py-28', className)}>
      <div className="mx-auto max-w-[1120px]">
        <div className="mx-auto max-w-[720px] text-center">
          <p className="eyebrow">{eyebrow}</p>
          <h2 className="font-display mt-3 text-[32px] leading-[1.15] font-semibold tracking-[-0.025em] text-balance sm:text-[48px]">
            <Title text={title} />
          </h2>
          {sub && <p className="mx-auto mt-5 max-w-[620px] text-[17px] leading-[1.65] text-pretty text-muted sm:text-[19px]">{sub}</p>}
        </div>
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

const WEB_CLIENTS = ['Claude.ai', 'ChatGPT'];
const LOCAL_CLIENTS = ['Cursor', 'Claude Code', 'Codex', 'memgate-cli'];

/** One curve per row: clients fan in to the gateway, the gateway fans out to store and console. */
function useFlowPaths(container: React.RefObject<HTMLDivElement | null>) {
  const [paths, setPaths] = useState<string[]>([]);
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const measure = () => {
      if (window.innerWidth < 768) return setPaths([]);
      const box = el.getBoundingClientRect();
      const rel = (r: DOMRect) => ({ l: r.left - box.left, r: r.right - box.left, cy: r.top - box.top + r.height / 2 });
      const gw = el.querySelector<HTMLElement>('[data-flow="gateway"]');
      if (!gw) return;
      const g = rel(gw.getBoundingClientRect());
      const curve = (x1: number, y1: number, x2: number, y2: number) => {
        const dx = (x2 - x1) * 0.55;
        return `M${x1 + 6} ${y1} C${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2 - 6} ${y2}`;
      };
      const out: string[] = [];
      el.querySelectorAll<HTMLElement>('[data-flow="client"]').forEach((n) => {
        const c = rel(n.getBoundingClientRect());
        out.push(curve(c.r, c.cy, g.l, g.cy));
      });
      el.querySelectorAll<HTMLElement>('[data-flow="sink"]').forEach((n) => {
        const c = rel(n.getBoundingClientRect());
        out.push(curve(g.r, g.cy, c.l, c.cy));
      });
      setPaths(out);
    };
    measure();
    // Rows fade up into place: measure again once the entrance animation has settled.
    const settle = setTimeout(measure, 900);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(settle);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [container]);
  return paths;
}

function ClientGroup({ label, names, offset }: { label: string; names: string[]; offset: number }) {
  return (
    <div>
      <p className="mb-2 text-center text-[13px] font-medium text-muted md:text-left">{label}</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
        {names.map((c, i) => (
          <div key={c} data-flow="client" className="animate-fade-up flex h-10 items-center rounded-xl border border-hairline bg-white px-3.5 text-[14px] font-medium" style={{ animationDelay: `${(offset + i) * 60}ms` }}>
            <span className="truncate">{c}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FlowDiagram() {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const paths = useFlowPaths(ref);
  return (
    <div className="card relative overflow-hidden p-6 sm:p-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_220px_at_50%_0%,rgba(0,113,227,0.06),transparent)]" />
      <div ref={ref} className="relative grid items-center gap-6 md:grid-cols-[1fr_88px_1.05fr_88px_1fr] md:gap-0">
        <svg className="pointer-events-none absolute inset-0 hidden h-full w-full md:block" aria-hidden="true">
          {paths.map((d, i) => (
            <path key={i} d={d} className="flow-line" fill="none" stroke="rgb(0 113 227 / 0.4)" strokeWidth="1" strokeLinecap="round" />
          ))}
        </svg>
        {/* Clients, grouped by how they connect */}
        <div className="space-y-5">
          <ClientGroup label={t.how.groupWeb} names={WEB_CLIENTS} offset={0} />
          <ClientGroup label={t.how.groupLocal} names={LOCAL_CLIENTS} offset={2} />
        </div>
        <FlowArrow />
        {/* Gateway */}
        <div className="relative flex flex-col items-center">
          <div data-flow="gateway" className="relative flex w-full max-w-[260px] flex-col items-center rounded-[22px] border border-accent/20 bg-white px-6 py-7 text-center shadow-[0_18px_40px_-18px_rgba(0,113,227,0.45)]">
            <div className="absolute -inset-px rounded-[22px] bg-[linear-gradient(180deg,rgba(0,113,227,0.08),transparent_60%)]" />
            <div className="relative">
              <Logo size={44} />
            </div>
            <p className="relative mt-3 text-[17px] font-semibold tracking-tight">{t.how.gateway}</p>
            <p className="relative mt-1.5 text-[13px] text-muted">{t.how.gatewayDetail}</p>
          </div>
        </div>
        <FlowArrow />
        {/* Store + you */}
        <div className="grid grid-cols-1 gap-3 self-center sm:grid-cols-2 md:grid-cols-1">
          <Node icon="database" title={t.how.store} detail={t.how.storeDetail} />
          <Node icon="eye" title={t.how.you} detail={t.how.youDetail} />
        </div>
      </div>
    </div>
  );
}

/** Mobile only: on md+ the fan-in curves replace it. */
function FlowArrow() {
  return (
    <div className="flex justify-center text-accent/60" aria-hidden="true">
      <svg className="md:hidden" width="24" height="40" viewBox="0 0 24 40" fill="none">
        <path className="flow-line" d="M12 2v32" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <path d="m7 30 5 6 5-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Node({ icon, title, detail }: { icon: IconName; title: string; detail: string }) {
  return (
    <div data-flow="sink" className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-hairline bg-white p-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ivory text-ink-2">
        <Icon name={icon} size={20} />
      </div>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-[13px] text-muted">{detail}</p>
      </div>
    </div>
  );
}

/** Step text where |segments| are commands. */
function StepText({ text }: { text: string }) {
  return (
    <>
      {text.split('|').map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="kbd-code whitespace-nowrap">
            {part}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

const FEATURE_ICONS: IconName[] = ['share', 'pen', 'lock', 'search', 'shield', 'code'];
const PRIVACY_ICONS: IconName[] = ['text', 'key', 'download', 'server'];

export function Landing() {
  const { t, lang } = useI18n();
  const { config } = useApp();
  const cta = useCta();
  const repo = repoUrl(config);
  const note = cta.kind === 'selfhost' ? t.hero.note.split(' · ').slice(1).join(' · ') : t.hero.note;
  return (
    <div className="min-h-screen">
      <PublicHeader />
      <main>
        {/* Hero */}
        <section className="relative overflow-hidden px-5 pt-16 pb-16 sm:px-8 sm:pt-24 sm:pb-24">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(900px_420px_at_50%_-120px,#ffffff_0%,rgba(255,255,255,0)_70%)]" />
          <div className="relative mx-auto max-w-[920px] text-center">
            <div className="animate-fade-up pill mx-auto">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              {t.hero.eyebrow}
            </div>
            <h1 className="animate-fade-up font-display mt-7 text-[44px] leading-[1.06] font-semibold tracking-[-0.035em] text-balance sm:text-[76px]" style={{ animationDelay: '60ms' }}>
              <span className="block">{t.hero.title1}</span>
              <span className="block text-accent">{t.hero.title2}</span>
            </h1>
            <p className="animate-fade-up mx-auto mt-7 max-w-[720px] text-[17px] leading-[1.7] text-pretty text-muted sm:text-[20px]" style={{ animationDelay: '120ms' }}>
              {t.hero.sub.split('|').map((line, i) => (
                <span key={i}>
                  {i > 0 && <br className="max-sm:hidden" />}
                  {i > 0 && <span className="sm:hidden">{lang === 'en' ? ' ' : ''}</span>}
                  {line}
                </span>
              ))}
            </p>
            <div className="animate-fade-up mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row" style={{ animationDelay: '180ms' }}>
              {cta.kind === 'selfhost' ? (
                <a href={cta.href} target="_blank" rel="noreferrer" className="btn btn-primary btn-lg w-full sm:w-auto">
                  <Icon name="server" size={18} />
                  {cta.label}
                </a>
              ) : (
                <Link href={cta.href} className="btn btn-primary btn-lg w-full sm:w-auto">
                  {cta.kind === 'console' ? t.nav.openConsole : t.hero.cta}
                  <Icon name="arrowRight" size={18} />
                </Link>
              )}
              <a href={repo} target="_blank" rel="noreferrer" className="btn btn-secondary btn-lg w-full sm:w-auto">
                <GitHubMark size={18} />
                {t.hero.secondary}
              </a>
            </div>
            <p className="animate-fade-up mt-6 text-[13px] text-muted" style={{ animationDelay: '240ms' }}>
              {note}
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
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-soft text-[14px] font-semibold text-accent-ink">{i + 1}</span>
                <h3 className="mt-5 text-[19px] font-semibold tracking-tight">{s.t}</h3>
                <p className="mt-2 text-[15px] leading-[1.65] text-muted">
                  <StepText text={s.d} />
                </p>
              </li>
            ))}
          </ol>
        </Section>

        {/* Features */}
        <Section id="features" eyebrow={t.features.eyebrow} title={t.features.title} className="bg-ivory">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {t.features.items.map((f, i) => (
              <div key={f.t} className="card p-7">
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
        <Section id="privacy" eyebrow={t.privacy.eyebrow} title={t.privacy.title} className="bg-ivory">
          <div className="grid gap-4 sm:grid-cols-2">
            {t.privacy.items.map((p, i) => (
              <div key={p.t} className="flex gap-4 rounded-[var(--radius-card)] border border-hairline bg-white p-6 sm:p-7">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ivory text-ink-2">
                  <Icon name={PRIVACY_ICONS[i]!} size={20} />
                </div>
                <div>
                  <h3 className="text-[17px] font-semibold tracking-tight">{p.t}</h3>
                  <p className="mt-1.5 text-[15px] leading-[1.65] text-muted">{p.d}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="mx-auto mt-8 max-w-[760px] text-center text-[13px] leading-[1.7] text-muted">{t.privacy.honest}</p>
        </Section>
      </main>

      <footer className="border-t border-hairline bg-white px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1120px] flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Logo size={24} />
            <div>
              <p className="text-[14px] font-semibold">MemGate</p>
              <p className="text-[13px] text-muted">{t.footer.made}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-muted">
            <a href={repo} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-ink">
              <GitHubMark size={15} /> GitHub
            </a>
            <a href={selfHostUrl(config)} target="_blank" rel="noreferrer" className="hover:text-ink">
              {t.footer.selfHost}
            </a>
            <span className="inline-flex items-center gap-x-6 whitespace-nowrap">
              <span>{t.footer.license}</span>
              <span>v{config?.version ?? '0.1.0'}</span>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
