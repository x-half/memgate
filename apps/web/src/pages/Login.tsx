import { useEffect } from "react";
import { Brand, GitHubMark, Icon } from "../components/Icon";
import { LangToggle } from "../components/ui";
import { useI18n } from "../i18n";
import {
  Link,
  navigate,
  selfHostUrl,
  signInOpen,
  useApp,
  useLocation,
} from "../lib";

/** Same rule as the worker's safeNext: same-origin relative paths only, no control characters or backslashes. */
function safeNext(v: string | null) {
  // eslint-disable-next-line no-control-regex
  if (
    !v ||
    v.length > 2048 ||
    !v.startsWith("/") ||
    v.startsWith("//") ||
    /[\u0000-\u001F\u007F-\u009F\\]/.test(v)
  )
    return "/dashboard";
  try {
    if (new URL(v, location.origin).origin !== location.origin)
      return "/dashboard";
  } catch {
    return "/dashboard";
  }
  return v;
}

const serverPage = (p: string) =>
  p.startsWith("/authorize") ||
  p.startsWith("/cli/") ||
  p === "/device" ||
  p.startsWith("/device?");

export function Login() {
  const { t } = useI18n();
  const { config, user, loading } = useApp();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const next = safeNext(params.get("next"));
  const error = params.get("error");
  const review = params.get("review") === "1" && Boolean(config?.reviewLogin);
  const forOAuth = next.startsWith("/authorize");
  const forCli =
    next.startsWith("/cli/") ||
    next === "/device" ||
    next.startsWith("/device?");
  const open = signInOpen(config);

  useEffect(() => {
    if (!loading && user) {
      // Server-rendered pages (OAuth consent, CLI sign-in) need a full navigation.
      if (serverPage(next)) location.href = next;
      else navigate(next, true);
    }
  }, [loading, user, next]);

  const githubHref = `/auth/github?next=${encodeURIComponent(next)}`;
  const devHref = `/auth/dev?login=demo&next=${encodeURIComponent(next)}`;
  const withReview = (on: boolean) => {
    const p = new URLSearchParams(search);
    if (on) p.set("review", "1");
    else p.delete("review");
    p.delete("error");
    return `/login?${p.toString()}`;
  };

  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <header className="mx-auto flex h-14 w-full max-w-[1200px] items-center justify-between px-5 sm:px-8">
        <Link href="/" className="rounded-sm">
          <Brand />
        </Link>
        <LangToggle />
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pt-10 pb-16 sm:pt-[12vh]">
        <div className="w-full max-w-[400px]">
          <div className="panel p-6 sm:p-8">
            <h1 className="text-[22px] font-semibold">
              {review ? t.login.reviewTitle : t.login.title}
            </h1>
            <p className="mt-2 text-[14px] leading-[1.7] text-ink-2">
              {review
                ? t.login.reviewSub
                : open === false
                  ? t.login.notConfigured
                  : t.login.sub}
            </p>

            {(forOAuth || forCli) && (
              <div className="mt-5 flex items-start gap-2 rounded-md bg-sunken px-3 py-2.5 text-[13px] leading-[1.6] text-ink-2">
                <Icon name="link" className="mt-0.5 shrink-0 text-muted" />
                <span>{forCli ? t.login.continueCli : t.login.continueTo}</span>
              </div>
            )}
            {error &&
              !(open === false && error === "github_not_configured") && (
                <div
                  className="mt-5 flex items-start gap-2 rounded-md bg-danger-wash px-3 py-2.5 text-[13px] leading-[1.6] text-danger"
                  role="alert"
                >
                  <Icon name="alert" className="mt-0.5 shrink-0" />
                  <span>{t.login.errors[error] ?? t.common.error}</span>
                </div>
              )}

            {review ? (
              <form
                method="post"
                action="/auth/review"
                className="mt-6 space-y-4"
              >
                <input type="hidden" name="next" value={next} />
                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    {t.login.email}
                  </span>
                  <input
                    className="input mt-1.5 h-10 text-[16px] sm:text-[14px]"
                    type="email"
                    name="email"
                    autoComplete="username"
                    required
                    maxLength={254}
                  />
                </label>
                <label className="block">
                  <span className="text-[13px] font-medium text-ink">
                    {t.login.password}
                  </span>
                  <input
                    className="input mt-1.5 h-10 text-[16px] sm:text-[14px]"
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                    maxLength={256}
                  />
                </label>
                <button type="submit" className="btn btn-lg btn-primary w-full">
                  {t.login.reviewSubmit}
                </button>
                <a
                  href={withReview(false)}
                  className="block text-center text-[13px] text-muted hover:text-ink"
                >
                  {t.login.reviewBack}
                </a>
              </form>
            ) : (
              <div className="mt-6 space-y-2">
                {config?.github !== false && (
                  <a
                    href={githubHref}
                    className="btn btn-lg btn-primary w-full"
                  >
                    <GitHubMark size={18} />
                    {t.login.github}
                  </a>
                )}
                {open === false && (
                  <a
                    href={selfHostUrl(config)}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-lg btn-secondary w-full"
                  >
                    <Icon name="server" size={18} />
                    {t.login.guide}
                  </a>
                )}
                {config?.devLogin && (
                  <a href={devHref} className="btn btn-lg btn-secondary w-full">
                    <Icon name="terminal" size={18} />
                    {t.login.dev}
                  </a>
                )}
              </div>
            )}
            {open !== false && (
              <p className="mt-6 border-t border-line pt-4 text-[12px] leading-[1.7] text-muted">
                {t.login.terms}{" "}
                <a
                  href="/privacy"
                  className="underline decoration-line-strong underline-offset-2 hover:text-ink"
                >
                  {t.login.policies}
                </a>
              </p>
            )}
          </div>
          <div className="mt-5 flex items-center justify-between gap-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"
            >
              <Icon name="arrowRight" size={14} className="rotate-180" />
              {t.login.back}
            </Link>
            {config?.reviewLogin && !review && (
              <a
                href={withReview(true)}
                className="text-[12px] text-muted hover:text-ink"
              >
                {t.login.reviewLink}
              </a>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
