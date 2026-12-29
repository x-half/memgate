import { useEffect, useRef, useState, type ReactNode } from "react";
import { Brand, GitHubMark, Icon } from "../components/Icon";
import {
  AgentPrompt,
  CliSetup,
  ConnectGuide,
  LangToggle,
} from "../components/ui";
import { useI18n } from "../i18n";
import {
  cx,
  Link,
  mcpUrl,
  repoUrl,
  selfHostUrl,
  signInOpen,
  useApp,
} from "../lib";

/** Primary call to action: open the console, sign in, or (when this site has no sign-in) self-host. */
function useCta() {
  const { t } = useI18n();
  const { user, config } = useApp();
  const open = signInOpen(config);
  if (user)
    return {
      kind: "console" as const,
      href: "/dashboard",
      label: t.nav.openConsole,
    };
  if (open === false)
    return {
      kind: "selfhost" as const,
      href: selfHostUrl(config),
      label: t.hero.selfHost,
    };
  return { kind: "login" as const, href: "/login", label: t.nav.signIn };
}

function useNavLinks() {
  const { t } = useI18n();
  return [
    ["#connect", t.nav.connect],
    ["#how", t.nav.how],
    ["#features", t.nav.features],
    ["#privacy", t.nav.privacy],
  ] as const;
}

function MobileNav() {
  const { t } = useI18n();
  const { config } = useApp();
  const links = useNavLinks();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) =>
      !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", on);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", on);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="relative md:hidden" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 transition-colors hover:bg-hover"
        aria-label={t.common.more}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Icon name="menu" size={18} />
      </button>
      {open && (
        <div
          role="menu"
          className="menu animate-rise-in absolute right-0 mt-1 w-48"
        >
          {links.map(([href, label]) => (
            <a
              key={href}
              role="menuitem"
              href={href}
              onClick={() => setOpen(false)}
              className="menu-item"
            >
              {label}
            </a>
          ))}
          <div className="my-1 h-px bg-line" />
          <a
            role="menuitem"
            href={repoUrl(config)}
            target="_blank"
            rel="noreferrer"
            className="menu-item"
          >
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
  const links = useNavLinks();
  const cta = useCta();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header
      className={cx(
        "sticky top-0 z-40 border-b bg-paper transition-colors duration-150",
        scrolled ? "border-line" : "border-transparent",
      )}
    >
      <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-8 px-5 sm:px-8">
        <Link href="/" className="rounded-sm">
          <Brand />
        </Link>
        <nav className="hidden items-center gap-6 text-[13px] text-ink-2 md:flex">
          {links.map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="transition-colors hover:text-ink"
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <a
            href={repoUrl(config)}
            className="hidden h-8 w-8 items-center justify-center rounded-sm text-ink-2 transition-colors hover:bg-hover hover:text-ink md:flex"
            aria-label="GitHub"
            target="_blank"
            rel="noreferrer"
          >
            <GitHubMark size={16} />
          </a>
          <LangToggle />
          {/* No sign-in on this deployment: the hero offers self-hosting instead of a dead-end button. */}
          {cta.kind !== "selfhost" && (
            <Link href={cta.href} className="btn btn-sm btn-primary">
              {cta.label}
            </Link>
          )}
          <MobileNav />
        </div>
      </div>
    </header>
  );
}

/** Text where |segments| are commands. */
function StepText({ text }: { text: string }) {
  return (
    <>
      {text.split("|").map((part, i) =>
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

/** The hero visual is the product itself: a page of the memory notebook, written by different AIs. */
function NotebookSample() {
  const { t } = useI18n();
  const s = t.sample;
  return (
    <figure className="panel overflow-hidden" aria-label={s.caption}>
      <div className="flex h-11 items-center gap-3 border-b border-line px-4">
        <span className="text-[13px] font-medium">{s.header}</span>
        <span className="tnum text-[12px] text-muted">{s.count}</span>
        <span className="ml-auto rounded-xs border border-line px-1.5 py-px text-[11px] text-muted">
          {s.badge}
        </span>
      </div>
      <ol className="divide-y divide-line">
        {s.entries.map((e) => (
          <li
            key={e.title}
            className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:grid-cols-[64px_minmax(0,1fr)]"
          >
            <span className="tnum pt-0.5 text-[12px] text-muted">{e.when}</span>
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-ink">{e.title}</p>
              <p className="mt-0.5 line-clamp-2 text-[13px] leading-[1.6] text-ink-2">
                {e.body}
              </p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                <span className="font-mono text-ink-2">{e.topic}</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-accent"
                    aria-hidden="true"
                  />
                  {e.via}
                </span>
              </p>
            </div>
          </li>
        ))}
      </ol>
      <div className="border-t border-line bg-sunken px-4 py-3 font-mono text-[12px] leading-[1.7] text-ink-2">
        <p>
          <span className="text-muted">{s.recallWho}</span> memory_search(
          <span className="text-accent-ink">"{s.recallQuery}"</span>)
        </p>
        <p className="text-muted">→ {s.recallHit}</p>
      </div>
    </figure>
  );
}

/** Section heading; `|` in the title marks where a line may break (Chinese headings must not break mid-phrase). */
function SectionHead({
  label,
  title,
  sub,
  className,
}: {
  label: string;
  title: string;
  sub?: string;
  className?: string;
}) {
  const { lang } = useI18n();
  return (
    <div className={className}>
      <p className="label">{label}</p>
      <h2 className="mt-3 text-[26px] leading-[1.3] font-semibold text-balance sm:text-[32px]">
        {lang === "en"
          ? title.replace("|", " ")
          : title.split("|").map((part) => (
              <span key={part} className="inline-block">
                {part}
              </span>
            ))}
      </h2>
      {sub && (
        <p className="mt-3 max-w-[560px] text-[15px] leading-[1.75] text-pretty text-ink-2">
          {sub}
        </p>
      )}
    </div>
  );
}

function Section({
  id,
  children,
  className,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cx("px-5 py-16 sm:px-8 sm:py-24", className)}>
      <div className="mx-auto max-w-[1200px]">{children}</div>
    </section>
  );
}

export function Landing() {
  const { t } = useI18n();
  const { config } = useApp();
  const cta = useCta();
  const repo = repoUrl(config);
  const note =
    cta.kind === "selfhost"
      ? t.hero.note.split(" · ").slice(1).join(" · ")
      : t.hero.note;
  return (
    <div className="min-h-screen">
      <PublicHeader />
      <main>
        {/* Hero: left-aligned copy, the product on the right. */}
        <section className="px-5 pt-12 pb-16 sm:px-8 sm:pt-20 sm:pb-24">
          <div className="mx-auto grid max-w-[1200px] items-start gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,540px)] lg:gap-16">
            <div className="lg:pt-8">
              <p className="label">{t.hero.eyebrow}</p>
              <h1 className="mt-5 text-[36px] leading-[1.15] font-semibold sm:text-[52px]">
                <span className="block">{t.hero.title1}</span>
                <span className="block">{t.hero.title2}</span>
              </h1>
              <p className="mt-6 max-w-[520px] text-[16px] leading-[1.8] text-ink-2 sm:text-[17px]">
                {t.hero.sub}
              </p>
              <div className="mt-8 flex flex-col gap-2 sm:flex-row">
                {cta.kind === "selfhost" ? (
                  <a
                    href={cta.href}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-lg btn-primary"
                  >
                    <Icon name="server" size={18} />
                    {cta.label}
                  </a>
                ) : (
                  <Link href={cta.href} className="btn btn-lg btn-primary">
                    {cta.kind === "console" ? t.nav.openConsole : t.hero.cta}
                    <Icon name="arrowRight" size={18} />
                  </Link>
                )}
                <a
                  href={repo}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-lg btn-secondary"
                >
                  <GitHubMark size={18} />
                  {t.hero.secondary}
                </a>
              </div>
              <p className="mt-5 text-[13px] text-muted">{note}</p>
              <div className="mt-10 border-t border-line pt-5">
                <p className="text-[13px] text-muted">{t.hero.worksWith}</p>
                <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[13px] text-ink-2">
                  {[
                    "Claude.ai",
                    "ChatGPT",
                    "Claude Code",
                    "Cursor",
                    "Codex",
                    "stdio MCP",
                  ].map((c) => (
                    <span key={c}>{c}</span>
                  ))}
                </p>
              </div>
            </div>
            <NotebookSample />
          </div>
        </section>

        {/* Connect: steps on the left, the real snippet on the right. */}
        <Section id="connect" className="border-t border-line bg-surface">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
            <div>
              <SectionHead
                label={t.connect.eyebrow}
                title={t.connect.title}
                sub={t.connect.sub}
              />
              <ol className="mt-8 border-b border-line">
                {t.how.steps.map((s, i) => (
                  <li
                    key={s.t}
                    className="grid grid-cols-[36px_minmax(0,1fr)] border-t border-line py-4"
                  >
                    <span className="tnum font-mono text-[13px] leading-[24px] text-muted">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <h3 className="text-[15px] leading-[24px] font-semibold">
                        {s.t}
                      </h3>
                      <p className="mt-1 text-[14px] leading-[1.7] text-ink-2">
                        <StepText text={s.d} />
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="min-w-0 lg:pt-14">
              <CliSetup className="mb-8" />
              <AgentPrompt origin={mcpUrl(config).replace(/\/mcp$/, "")} />
              <h3 className="mt-8 mb-3 text-[13px] font-semibold text-ink-2">
                {t.connect.manual}
              </h3>
              <div className="panel p-4 sm:p-5">
                <ConnectGuide
                  url={mcpUrl(config)}
                  token="mg_sk_…"
                  initial="cursor"
                />
              </div>
            </div>
          </div>
        </Section>

        {/* Boundaries: what an AI can and cannot do, and what happens on each write. */}
        <Section id="how" className="border-t border-line">
          <SectionHead
            label={t.bounds.eyebrow}
            title={t.bounds.title}
            sub={t.bounds.sub}
          />
          <div className="mt-10 grid gap-8 md:grid-cols-2 md:gap-12">
            {[
              {
                title: t.bounds.can,
                items: t.bounds.canItems,
                icon: "check" as const,
              },
              {
                title: t.bounds.cannot,
                items: t.bounds.cannotItems,
                icon: "x" as const,
              },
            ].map((col) => (
              <div key={col.title}>
                <h3 className="border-b border-line pb-2 text-[14px] font-semibold">
                  {col.title}
                </h3>
                <ul className="mt-1">
                  {col.items.map((it) => (
                    <li
                      key={it}
                      className="flex gap-3 border-b border-line py-3 text-[14px] leading-[1.6] text-ink-2"
                    >
                      <Icon
                        name={col.icon}
                        className={cx(
                          "mt-[3px] shrink-0",
                          col.icon === "check" ? "text-ok" : "text-muted",
                        )}
                      />
                      <span>{it}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-12">
            <p className="text-[13px] text-muted">{t.bounds.pipelineTitle}</p>
            <ol className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 font-mono text-[12.5px]">
              {t.bounds.pipeline.map((p, i) => (
                <li key={p} className="flex items-center gap-2">
                  {i > 0 && (
                    <Icon
                      name="chevronRight"
                      size={14}
                      className="text-faint"
                    />
                  )}
                  <span
                    className={cx(
                      "rounded-xs border px-2 py-1",
                      i === t.bounds.pipeline.length - 1
                        ? "border-accent/40 text-accent-ink"
                        : "border-line-strong text-ink-2",
                    )}
                  >
                    {p}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </Section>

        {/* Features: ruled definition rows, no cards and no icons. */}
        <Section id="features" className="border-t border-line bg-surface">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16">
            <SectionHead
              label={t.features.eyebrow}
              title={t.features.title}
              className="lg:sticky lg:top-24 lg:self-start"
            />
            <dl className="border-b border-line">
              {t.features.items.map((f) => (
                <div
                  key={f.t}
                  className="grid gap-1 border-t border-line py-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-8"
                >
                  <dt className="text-[15px] font-semibold">{f.t}</dt>
                  <dd className="text-[14px] leading-[1.75] text-ink-2">
                    {f.d}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </Section>

        {/* Privacy: an honest note on a darker band. */}
        <Section id="privacy" className="border-t border-line bg-sunken">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-16">
            <div>
              <SectionHead label={t.privacy.eyebrow} title={t.privacy.title} />
              <p className="mt-4 text-[13px] leading-[1.75] text-muted">
                {t.privacy.honest}
              </p>
            </div>
            <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
              {t.privacy.items.map((p, i) => (
                <div key={p.t} className="border-t border-line-strong pt-4">
                  <h3 className="flex items-baseline gap-3 text-[15px] font-semibold">
                    <span className="tnum font-mono text-[12px] font-normal text-muted">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    {p.t}
                  </h3>
                  <p className="mt-2 text-[14px] leading-[1.75] text-ink-2">
                    {p.d}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Section>
      </main>

      <footer className="border-t border-line px-5 py-8 sm:px-8">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-4 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Brand />
            <span className="max-sm:hidden">{t.footer.made}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href={repo}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-ink"
            >
              <GitHubMark size={14} /> GitHub
            </a>
            <a
              href={selfHostUrl(config)}
              target="_blank"
              rel="noreferrer"
              className="hover:text-ink"
            >
              {t.footer.selfHost}
            </a>
            <a href="/privacy" className="hover:text-ink">
              {t.footer.privacy}
            </a>
            <a href="/terms" className="hover:text-ink">
              {t.footer.terms}
            </a>
            <a href="/support" className="hover:text-ink">
              {t.footer.support}
            </a>
            <span>{t.footer.license}</span>
            <span className="tnum font-mono">
              v{config?.version ?? "0.1.0"}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
