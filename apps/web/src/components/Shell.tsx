import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { api, cx, getCsrf, Link, navigate, useApp, useLocation } from '../lib';
import { Icon, Logo } from './Icon';
import { ConfirmDialog, LangToggle } from './ui';

function Avatar({ name, url, size = 30 }: { name: string; url: string | null; size?: number }) {
  return url ? (
    <img src={url} alt="" width={size} height={size} className="rounded-full border border-hairline object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="flex items-center justify-center rounded-full bg-gradient-to-b from-[#e8e8ed] to-[#d9d9de] text-[13px] font-semibold text-ink-2" style={{ width: size, height: size }}>
      {[...name][0]?.toUpperCase() ?? 'U'}
    </span>
  );
}

function UserMenu() {
  const { t } = useI18n();
  const { user, refresh } = useApp();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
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
  if (!user) return null;
  const login = user.login ?? user.id;
  const signOut = async () => {
    await fetch('/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': getCsrf() } }).catch(() => {});
    await refresh();
    navigate('/');
  };
  const deleteAccount = async () => {
    setBusy(true);
    setErr('');
    try {
      await api('/account', { method: 'DELETE', json: { confirm: login } });
      await refresh();
      navigate('/');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-full p-0.5 transition hover:bg-black/[0.04] sm:pr-2.5" aria-haspopup="menu" aria-expanded={open}>
        <Avatar name={login} url={user.avatarUrl} />
        <span className="hidden max-w-[140px] truncate text-[13px] font-medium sm:block">{login}</span>
        <Icon name="chevronDown" size={14} className="hidden text-muted sm:block" />
      </button>
      {open && (
        <div role="menu" className="animate-scale-in absolute right-0 mt-2 w-60 origin-top-right overflow-hidden rounded-2xl border border-hairline bg-white/95 p-1.5 backdrop-blur" style={{ boxShadow: 'var(--shadow-lift)' }}>
          <div className="px-3 py-2.5">
            <p className="truncate text-[14px] font-semibold">{user.name ?? login}</p>
            <p className="truncate text-[13px] text-muted">@{login}</p>
          </div>
          <div className="my-1 h-px bg-hairline" />
          <button role="menuitem" onClick={signOut} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[14px] hover:bg-ivory">
            <Icon name="logout" size={17} className="text-muted" /> {t.app.signOut}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setConfirmText('');
              setDeleting(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[14px] text-danger hover:bg-danger-soft"
          >
            <Icon name="trash" size={17} /> {t.app.deleteAccount}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={deleting}
        danger
        title={t.account.title}
        body={t.account.body}
        confirmLabel={t.account.button}
        cancelLabel={t.dash.cancel}
        busy={busy}
        confirmDisabled={confirmText !== login}
        onConfirm={deleteAccount}
        onClose={() => setDeleting(false)}
      >
        <label className="mt-5 block text-[13px] font-medium text-ink-2">
          {t.account.confirm(login)}
          <input className="input mt-2 font-mono" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        {err && <p className="mt-2 text-[13px] text-danger">{err}</p>}
      </ConfirmDialog>
    </div>
  );
}

const TABS = [
  { href: '/dashboard', key: 'memories', icon: 'layers' },
  { href: '/tokens', key: 'tokens', icon: 'key' },
  { href: '/audit', key: 'audit', icon: 'clock' },
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { path } = useLocation();
  const { user, loading } = useApp();
  useEffect(() => {
    if (!loading && !user) navigate(`/login?next=${encodeURIComponent(path)}`, true);
  }, [loading, user, path]);

  const tabs = (
    <>
      {TABS.map((tab) => {
        const active = path === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cx(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors',
              active ? 'bg-black/[0.06] text-ink' : 'text-muted hover:bg-black/[0.04] hover:text-ink',
            )}
            aria-current={active ? 'page' : undefined}
          >
            <Icon name={tab.icon} size={15} />
            {t.app[tab.key]}
          </Link>
        );
      })}
    </>
  );

  return (
    <div className="min-h-screen bg-pearl">
      <header className="glass sticky top-0 z-40 border-b border-hairline">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-4 px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-tight">
            <Logo size={26} />
            <span className="hidden sm:inline">MemGate</span>
          </Link>
          <nav className="ml-2 hidden items-center gap-1 md:flex">{tabs}</nav>
          <div className="ml-auto flex items-center gap-2.5">
            <LangToggle />
            <UserMenu />
          </div>
        </div>
        <nav className="no-scrollbar flex gap-1 overflow-x-auto px-5 pb-2.5 md:hidden">{tabs}</nav>
      </header>
      <main className="mx-auto max-w-[1120px] px-5 pt-8 pb-20 sm:px-8 sm:pt-10">
        {loading || !user ? (
          <div className="space-y-4">
            <div className="skeleton h-9 w-56 rounded-xl" />
            <div className="skeleton h-28 rounded-[20px]" />
            <div className="skeleton h-28 rounded-[20px]" />
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}

export { Avatar };
