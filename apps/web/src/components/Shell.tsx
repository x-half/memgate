import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { api, cx, getCsrf, Link, navigate, useApp, useLocation, type Stats } from '../lib';
import { Brand, Icon, type IconName } from './Icon';
import { ConfirmDialog, LangToggle } from './ui';

// ---------------------------------------------------------------------------
// Topics: shared by the sidebar tree and the memories page.

export interface TopicRow {
  topic: string;
  count: number;
  updated_at: number;
}
interface TopicsState {
  active: TopicRow[];
  archived: TopicRow[];
  stats: Stats;
}
const TopicsCtx = createContext<{ topics: TopicsState | null; failed: boolean; reload: () => Promise<void> }>({ topics: null, failed: false, reload: async () => {} });
export const useTopics = () => useContext(TopicsCtx);

function TopicsProvider({ children }: { children: ReactNode }) {
  const [topics, setTopics] = useState<TopicsState | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    try {
      const r = await api<{ topics: TopicRow[]; archivedTopics: TopicRow[]; stats: Stats }>('/topics');
      setTopics({ active: r.topics, archived: r.archivedTopics, stats: r.stats });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return <TopicsCtx.Provider value={{ topics, failed, reload }}>{children}</TopicsCtx.Provider>;
}

/** Where the memories page is filtered, read from the URL (?topic=…&status=archived). */
export function useMemoryFilter() {
  const { search } = useLocation();
  const p = new URLSearchParams(search);
  return { topic: p.get('topic'), status: (p.get('status') === 'archived' ? 'archived' : 'active') as 'active' | 'archived' };
}
export function memoriesHref(topic: string | null, status: 'active' | 'archived' = 'active') {
  const p = new URLSearchParams();
  if (status === 'archived') p.set('status', 'archived');
  if (topic) p.set('topic', topic);
  const q = p.toString();
  return `/dashboard${q ? `?${q}` : ''}`;
}

// ---------------------------------------------------------------------------

function Avatar({ name, url, size = 24 }: { name: string; url: string | null; size?: number }) {
  return url ? (
    <img src={url} alt="" width={size} height={size} className="shrink-0 rounded-full border border-line object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-selected text-[11px] font-semibold text-ink-2" style={{ width: size, height: size }}>
      {[...name][0]?.toUpperCase() ?? 'U'}
    </span>
  );
}

function UserMenu({ up, showName }: { up?: boolean; showName?: boolean }) {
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
    <div className={cx('relative', showName && 'min-w-0 flex-1')} ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={cx('flex h-8 items-center gap-2 rounded-sm px-1.5 text-left transition-colors hover:bg-hover', showName && 'w-full')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={showName ? undefined : login}
      >
        <Avatar name={login} url={user.avatarUrl} />
        {showName && <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{login}</span>}
        <Icon name="chevronDown" size={14} className={cx('shrink-0 text-muted', up && 'rotate-180')} />
      </button>
      {open && (
        <div role="menu" className={cx('menu animate-rise-in absolute z-40 w-56', up ? 'bottom-full left-0 mb-1' : 'right-0 mt-1')}>
          <div className="px-2.5 py-2">
            <p className="truncate text-[14px] font-medium">{user.name ?? login}</p>
            <p className="truncate font-mono text-[12px] text-muted">@{login}</p>
          </div>
          <div className="my-1 h-px bg-line" />
          <button role="menuitem" onClick={signOut} className="menu-item">
            <Icon name="logout" className="text-muted" /> {t.app.signOut}
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setConfirmText('');
              setDeleting(true);
            }}
            className="menu-item text-danger hover:bg-danger-wash"
          >
            <Icon name="trash" /> {t.app.deleteAccount}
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
        <label className="mt-4 block text-[13px] font-medium text-ink-2">
          {t.account.confirm(login)}
          <input className="input mt-2 font-mono" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        {err && <p className="mt-2 text-[13px] text-danger">{err}</p>}
      </ConfirmDialog>
    </div>
  );
}

const NAV = [
  { href: '/dashboard', key: 'memories', icon: 'book' },
  { href: '/tokens', key: 'tokens', icon: 'key' },
  { href: '/audit', key: 'audit', icon: 'clock' },
] as const satisfies readonly { href: string; key: string; icon: IconName }[];

function Count({ n }: { n: number | undefined }) {
  return <span className="tnum ml-auto pl-2 font-mono text-[12px] text-muted">{n ?? ''}</span>;
}

/** Left sidebar (≥1024 px): workspace nav, the topic tree under Memories, archived, then the account. */
function Sidebar() {
  const { t } = useI18n();
  const { path } = useLocation();
  const { topics } = useTopics();
  const filter = useMemoryFilter();
  const [open, setOpen] = useState(true);
  const onDash = path === '/dashboard';
  const item = (active: boolean) =>
    cx('relative flex h-8 items-center gap-2 rounded-sm px-2 text-[13px] transition-colors', active ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink');
  return (
    <div className="hidden w-[248px] shrink-0 border-r border-line bg-sunken lg:block">
    <aside className="sticky top-0 flex h-screen flex-col">
      <div className="flex h-14 items-center px-4">
        <Link href="/" className="rounded-sm">
          <Brand />
        </Link>
      </div>
      <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pt-2 pb-4" aria-label={t.app.nav}>
        <p className="px-2 pb-1 text-[12px] text-muted">{t.app.workspace}</p>
        <ul className="space-y-0.5">
          {NAV.map((n) => {
            const active = path === n.href && !(n.href === '/dashboard' && (filter.topic || filter.status === 'archived'));
            return (
              <li key={n.href}>
                <div className="flex items-center">
                  <Link href={n.href} className={cx(item(active), 'flex-1')} aria-current={path === n.href ? 'page' : undefined}>
                    <Icon name={n.icon} className={active ? 'text-ink' : 'text-muted'} />
                    {t.app[n.key]}
                    {n.key === 'memories' && <Count n={topics?.stats.active} />}
                  </Link>
                  {n.key === 'memories' && (
                    <button
                      type="button"
                      onClick={() => setOpen((o) => !o)}
                      className="ml-0.5 flex h-8 w-6 items-center justify-center rounded-sm text-muted hover:bg-hover hover:text-ink"
                      aria-expanded={open}
                      aria-label={t.dash.topics}
                    >
                      <Icon name="chevronDown" size={14} className={cx('transition-transform', !open && '-rotate-90')} />
                    </button>
                  )}
                </div>
                {n.key === 'memories' && open && (
                  <ul className="relative mt-0.5 mb-1 ml-[15px] space-y-0.5 border-l border-line-strong pl-2">
                    {(topics?.active ?? []).map((r) => {
                      const on = onDash && filter.status === 'active' && filter.topic === r.topic;
                      return (
                        <li key={r.topic}>
                          <Link href={memoriesHref(r.topic)} className={item(on)} aria-current={on ? 'true' : undefined}>
                            {on && <span className="absolute top-1.5 bottom-1.5 -left-[9px] w-0.5 bg-accent" aria-hidden="true" />}
                            <span className="truncate font-mono text-[12.5px]">{r.topic}</span>
                            <Count n={r.count} />
                          </Link>
                        </li>
                      );
                    })}
                    {!topics && [0, 1, 2].map((i) => <li key={i} className="skeleton my-1 h-6 rounded-sm" />)}
                    {topics && topics.archived.length > 0 && (
                      <li>
                        <Link href={memoriesHref(null, 'archived')} className={item(onDash && filter.status === 'archived')}>
                          <Icon name="archive" size={14} className="text-muted" />
                          {t.dash.archived}
                          <Count n={topics.stats.archived} />
                        </Link>
                      </li>
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="flex items-center gap-2 border-t border-line px-3 py-3">
        <UserMenu up showName />
        <LangToggle />
      </div>
    </aside>
    </div>
  );
}

/** Top bar below 1024 px. */
function TopBar() {
  const { t } = useI18n();
  const { path } = useLocation();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper lg:hidden">
      <div className="flex h-12 items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="rounded-sm">
          <Brand compact />
        </Link>
        <nav className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label={t.app.nav}>
          {NAV.map((n) => {
            const active = path === n.href;
            return (
              <Link
                key={n.href}
                href={n.href}
                aria-current={active ? 'page' : undefined}
                className={cx('flex h-8 shrink-0 items-center rounded-sm px-2.5 text-[13px] transition-colors', active ? 'bg-selected font-medium text-ink' : 'text-ink-2 hover:bg-hover')}
              >
                {t.app[n.key]}
              </Link>
            );
          })}
        </nav>
        <LangToggle className="max-sm:hidden" />
        <UserMenu />
      </div>
    </header>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { path } = useLocation();
  const { user, loading } = useApp();
  useEffect(() => {
    if (!loading && !user) navigate(`/login?next=${encodeURIComponent(path)}`, true);
  }, [loading, user, path]);

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-paper p-6 lg:pl-[280px]">
        <div className="max-w-[720px] space-y-3 pt-8">
          <div className="skeleton h-7 w-48 rounded-sm" />
          <div className="skeleton h-16 rounded-lg" />
          <div className="skeleton h-16 rounded-lg" />
        </div>
      </div>
    );
  }
  return (
    <TopicsProvider>
      <div className="min-h-screen bg-paper lg:flex">
        <Sidebar />
        <div className="min-w-0 flex-1">
          <TopBar />
          <main className="mx-auto max-w-[1200px] px-4 pt-6 pb-16 sm:px-6 sm:pt-8 lg:px-10 lg:pt-10">{children}</main>
        </div>
      </div>
    </TopicsProvider>
  );
}

export { Avatar };
