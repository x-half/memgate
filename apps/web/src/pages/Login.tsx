import { useEffect } from 'react';
import { GitHubMark, Icon, Logo } from '../components/Icon';
import { LangToggle } from '../components/ui';
import { useI18n } from '../i18n';
import { Link, navigate, selfHostUrl, signInOpen, useApp, useLocation } from '../lib';

/** Same rule as the worker's safeNext: same-origin relative paths only, no control characters or backslashes. */
function safeNext(v: string | null) {
  // eslint-disable-next-line no-control-regex
  if (!v || v.length > 2048 || !v.startsWith('/') || v.startsWith('//') || /[\u0000-\u001F\u007F-\u009F\\]/.test(v)) return '/dashboard';
  try {
    if (new URL(v, location.origin).origin !== location.origin) return '/dashboard';
  } catch {
    return '/dashboard';
  }
  return v;
}

export function Login() {
  const { t } = useI18n();
  const { config, user, loading } = useApp();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const next = safeNext(params.get('next'));
  const error = params.get('error');
  const forOAuth = next.startsWith('/authorize');
  const open = signInOpen(config);

  useEffect(() => {
    if (!loading && user) {
      if (next.startsWith('/authorize')) location.href = next;
      else navigate(next, true);
    }
  }, [loading, user, next]);

  const githubHref = `/auth/github?next=${encodeURIComponent(next)}`;
  const devHref = `/auth/dev?login=demo&next=${encodeURIComponent(next)}`;

  return (
    <div className="flex min-h-screen flex-col bg-[radial-gradient(1200px_600px_at_50%_-200px,#fff_0%,#f5f5f7_70%)]">
      <header className="mx-auto flex h-16 w-full max-w-[1120px] items-center justify-between px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
          <Logo size={26} />
          MemGate
        </Link>
        <LangToggle />
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pt-8 pb-16 sm:items-center sm:pt-0">
        <div className="animate-fade-up w-full max-w-[420px]">
          <div className="card p-8 sm:p-10">
            <h1 className="font-display text-center text-[26px] font-semibold tracking-[-0.025em]">{t.login.title}</h1>
            <p className="mt-3 text-center text-[15px] leading-relaxed text-muted">{open === false ? t.login.notConfigured : t.login.sub}</p>

            {forOAuth && (
              <div className="mt-6 flex items-center gap-2.5 rounded-xl bg-accent-soft px-3.5 py-3 text-[13.5px] text-accent-ink">
                <Icon name="link" size={16} />
                <span>{t.login.continueTo}</span>
              </div>
            )}
            {error && !(open === false && error === 'github_not_configured') && (
              <div className="mt-6 flex items-start gap-2.5 rounded-xl bg-danger-soft px-3.5 py-3 text-[13.5px] text-danger" role="alert">
                <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
                <span>{t.login.errors[error] ?? t.common.error}</span>
              </div>
            )}

            <div className="mt-8 space-y-3">
              {config?.github !== false && (
                <a href={githubHref} className="btn btn-lg w-full bg-ink text-white hover:bg-black">
                  <GitHubMark size={20} />
                  {t.login.github}
                </a>
              )}
              {open === false && (
                <a href={selfHostUrl(config)} target="_blank" rel="noreferrer" className="btn btn-secondary btn-lg w-full">
                  <Icon name="server" size={18} />
                  {t.login.guide}
                </a>
              )}
              {config?.devLogin && (
                <a href={devHref} className="btn btn-secondary btn-lg w-full">
                  <Icon name="terminal" size={18} />
                  {t.login.dev}
                </a>
              )}
            </div>
            {open !== false && <p className="mt-7 text-center text-[13px] leading-relaxed text-muted">{t.login.terms}</p>}
          </div>
          <div className="mt-6 text-center">
            <Link href="/" className="text-[14px] text-muted hover:text-ink">
              ← {t.login.back}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
