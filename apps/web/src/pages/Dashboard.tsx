import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { memoriesHref, useMemoryFilter, useTopics } from '../components/Shell';
import { ConfirmDialog, Spinner, useOverflowFade, useToast } from '../components/ui';
import { formatDate, quote, relativeTime, useI18n } from '../i18n';
import { api, cx, isUnknownSource, Link, navigate, useApp, type Memory } from '../lib';

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function useWide(query = '(min-width: 1280px)') {
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return wide;
}

function ExportMenu() {
  const { t } = useI18n();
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
  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-secondary" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="download" className="text-muted" />
        <span>{t.dash.export}</span>
      </button>
      {open && (
        <div role="menu" className="menu animate-rise-in absolute right-0 z-30 mt-1 w-48">
          {[
            { href: '/api/export?format=json', label: t.dash.exportJson, ext: '.json' },
            { href: '/api/export?format=md', label: t.dash.exportMd, ext: '.md' },
          ].map((o) => (
            <a key={o.href} role="menuitem" href={o.href} onClick={() => setOpen(false)} className="menu-item justify-between">
              {o.label}
              <span className="font-mono text-[12px] text-muted">{o.ext}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 6);
  if (!terms.length) return <>{text}</>;
  const re = new RegExp(`(${terms.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-xs bg-accent-wash px-0.5 text-accent-ink">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

/** "via Cursor" with a vermilion dot: the one mark that says which AI wrote it. */
function Via({ agent, className }: { agent: string; className?: string }) {
  const { t } = useI18n();
  return (
    <span className={cx('inline-flex items-center gap-1.5', className)}>
      <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', isUnknownSource(agent) ? 'bg-line-strong' : 'bg-accent')} aria-hidden="true" />
      {isUnknownSource(agent) ? t.dash.unknownSource : t.dash.via(agent)}
    </span>
  );
}

function MemoryDetail({ m, query, onDelete, inline }: { m: Memory; query: string; onDelete: (m: Memory) => void; inline?: boolean }) {
  const { t, lang } = useI18n();
  const meta: [string, React.ReactNode][] = [
    [t.dash.source, isUnknownSource(m.source_agent) ? <span className="text-muted" title={m.source_agent}>{t.dash.unknownSource}</span> : m.source_agent],
    [t.dash.created, formatDate(m.created_at, lang, true)],
    [t.dash.updated, formatDate(m.updated_at, lang, true)],
    ['ID', <span className="font-mono text-[12px] break-all">{m.id}</span>],
  ];
  return (
    <div className={cx(!inline && 'panel p-6')}>
      {!inline && (
        <>
          <div className="flex items-center gap-2 text-[12px] text-muted">
            <span className="font-mono">{m.topic}</span>
            {m.status === 'archived' && (
              <span className="tag gap-1 font-sans">
                <Icon name="archive" size={14} />
                {t.dash.archived}
              </span>
            )}
          </div>
          <h2 className="mt-2 text-[18px] leading-[1.4] font-semibold break-words">
            <Highlight text={m.title} query={query} />
          </h2>
        </>
      )}
      <p className={cx('text-[14px] leading-[1.8] break-words whitespace-pre-wrap text-ink-2', !inline && 'mt-3')}>
        <Highlight text={m.content} query={query} />
      </p>
      {m.archived_reason && (
        <p className="mt-3 rounded-md bg-sunken px-3 py-2 text-[13px] text-ink-2">
          {t.dash.archivedReason}
          {m.archived_reason}
        </p>
      )}
      {m.tags.length > 0 && (
        <p className="mt-4 flex flex-wrap gap-1.5">
          {m.tags.map((tag) => (
            <span key={tag} className="tag">
              #{tag}
            </span>
          ))}
        </p>
      )}
      <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 border-t border-line pt-4 text-[13px]">
        {meta.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="tnum text-ink-2">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex justify-end">
        <button className="btn btn-sm btn-secondary text-danger hover:bg-danger-wash" onClick={() => onDelete(m)}>
          <Icon name="trash" size={14} />
          {t.dash.delete}
        </button>
      </div>
    </div>
  );
}

function MemoryRow({ m, query, selected, onSelect, expanded, children }: { m: Memory; query: string; selected: boolean; onSelect: () => void; expanded: boolean; children?: React.ReactNode }) {
  const { t, lang } = useI18n();
  const firstLine = m.content.replace(/\s+/g, ' ').trim();
  return (
    <li className={cx('relative', selected && 'bg-selected/60')}>
      {selected && <span className="absolute top-0 bottom-0 left-0 w-0.5 bg-accent" aria-hidden="true" />}
      <button type="button" onClick={onSelect} aria-expanded={expanded} className="block w-full px-4 py-3 text-left transition-colors hover:bg-hover/60 sm:px-5">
        <span className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
            <Highlight text={m.title} query={query} />
          </span>
          <span className="tnum shrink-0 text-[12px] text-muted" title={formatDate(m.updated_at, lang, true)}>
            {relativeTime(m.updated_at, lang)}
          </span>
        </span>
        {!expanded && (
          <span className="mt-1 block truncate text-[13px] text-ink-2">
            <Highlight text={firstLine} query={query} />
          </span>
        )}
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          <span className="font-mono text-ink-2">{m.topic}</span>
          <Via agent={m.source_agent} />
          {m.status === 'archived' && (
            <span className="inline-flex items-center gap-1">
              <Icon name="archive" size={14} />
              {t.dash.archived}
            </span>
          )}
        </span>
      </button>
      {expanded && <div className="px-4 pb-4 sm:px-5">{children}</div>}
    </li>
  );
}

export function Dashboard() {
  const { t, lang } = useI18n();
  const chips = useOverflowFade<HTMLElement>();
  const { refresh } = useApp();
  const { topics, reload: reloadTopics, failed: topicsFailed } = useTopics();
  const { topic, status } = useMemoryFilter();
  const toast = useToast();
  const wide = useWide();
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 250);
  const [items, setItems] = useState<Memory[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Memory | null>(null);
  const [busy, setBusy] = useState(false);

  const params = useMemo(() => {
    const p = new URLSearchParams({ status });
    if (topic) p.set('topic', topic);
    if (q) p.set('q', q);
    return p;
  }, [status, topic, q]);

  const load = useCallback(async () => {
    setError(false);
    try {
      const r = await api<{ memories: Memory[]; nextCursor: string | null }>(`/memories?${params}`);
      setItems(r.memories);
      setCursor(r.nextCursor);
    } catch {
      setError(true);
    }
  }, [params]);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  // Wide screens always show one memory in the detail pane; narrow ones expand a row in place.
  useEffect(() => {
    if (!items) return;
    if (wide && (!selected || !items.some((m) => m.id === selected))) setSelected(items[0]?.id ?? null);
  }, [items, wide, selected]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const p = new URLSearchParams(params);
      p.set('cursor', cursor);
      const r = await api<{ memories: Memory[]; nextCursor: string | null }>(`/memories?${p}`);
      setItems((prev) => [...(prev ?? []), ...r.memories]);
      setCursor(r.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      await api(`/memories/${toDelete.id}`, { method: 'DELETE' });
      setItems((prev) => prev?.filter((m) => m.id !== toDelete.id) ?? null);
      if (selected === toDelete.id) setSelected(null);
      setToDelete(null);
      toast(t.dash.deleted);
      reloadTopics();
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const stats = topics?.stats;
  const topicList = status === 'active' ? topics?.active : topics?.archived;
  const isEmptyAccount = stats && stats.active === 0 && stats.archived === 0;
  const current = items?.find((m) => m.id === selected) ?? null;
  const viewCount = topic ? topicList?.find((r) => r.topic === topic)?.count : status === 'archived' ? stats?.archived : stats?.active;

  const crumbs = (
    <p className="flex items-center gap-1.5 text-[13px] text-muted">
      <Link href="/dashboard" className="hover:text-ink">
        {t.app.memories}
      </Link>
      {(status === 'archived' || topic) && <Icon name="chevronRight" size={14} className="text-faint" />}
      {status === 'archived' && (topic ? <Link href={memoriesHref(null, 'archived')} className="hover:text-ink">{t.dash.archived}</Link> : <span className="text-ink">{t.dash.archived}</span>)}
      {status === 'archived' && topic && <Icon name="chevronRight" size={14} className="text-faint" />}
      {topic && <span className="font-mono text-ink">{topic}</span>}
    </p>
  );

  return (
    <div>
      {crumbs}
      <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="sr-only">{t.dash.title}</h1>
          <p className="flex items-baseline gap-2" aria-live="polite">
            <span className="tnum text-[36px] leading-none font-semibold tracking-[-0.02em]">{viewCount ?? '–'}</span>
            <span className="text-[15px] text-ink-2">{status === 'archived' ? t.dash.unitArchived : t.dash.unit}</span>
          </p>
          <p className="tnum mt-2 text-[13px] text-muted">{stats ? t.dash.stats(stats.active, stats.topics, stats.archived) : '\u00a0'}</p>
        </div>
        <div className={cx('flex items-center gap-2', isEmptyAccount && 'hidden')}>
          <label className="relative flex-1 md:w-[280px] md:flex-none">
            <span className="sr-only">{t.dash.search}</span>
            <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input className="input pl-9" placeholder={t.dash.search} value={query} onChange={(e) => setQuery(e.target.value)} type="search" />
          </label>
          <ExportMenu />
        </div>
      </div>

      {isEmptyAccount ? (
        <EmptyAccount />
      ) : (
        <>
          {/* Topic filter: always for archived; below 1024 px the sidebar tree is not shown, so it lives here. */}
          <nav ref={chips.ref} aria-label={t.dash.topics} className={cx('no-scrollbar -mx-4 mt-6 flex gap-1.5 overflow-x-auto px-4 sm:-mx-6 sm:px-6', status === 'active' && 'lg:hidden', chips.fade && 'fade-x')}>
            <Chip href={memoriesHref(null, status)} active={!topic} label={t.dash.all} />
            {topicList?.map((r) => (
              <Chip key={r.topic} href={memoriesHref(r.topic, status)} active={topic === r.topic} label={r.topic} count={r.count} mono />
            ))}
            {status === 'active' && topics && topics.archived.length > 0 && <Chip href={memoriesHref(null, 'archived')} active={false} label={t.dash.archived} count={topics.stats.archived} />}
            {status === 'archived' && <Chip href="/dashboard" active={false} label={t.dash.backToActive} />}
          </nav>

          <p className="mt-6 flex items-start gap-1.5 text-[12px] leading-[1.6] text-muted">
            <Icon name="lock" size={14} className="mt-px shrink-0" />
            <span>{t.app.readOnly}</span>
          </p>

          <div className={cx('mt-3 grid grid-cols-[minmax(0,1fr)] gap-6', wide && current && 'grid-cols-[minmax(0,1fr)_400px]')}>
            <section aria-label={t.dash.title} className="min-w-0">
              {error || topicsFailed ? (
                <div className="panel px-6 py-10">
                  <p className="text-[14px] text-ink-2">{t.common.error}</p>
                  <button
                    className="btn btn-secondary mt-4"
                    onClick={() => {
                      load();
                      reloadTopics();
                    }}
                  >
                    {t.common.retry}
                  </button>
                </div>
              ) : items === null ? (
                <div className="panel divide-y divide-line">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="space-y-2 px-5 py-4">
                      <div className="skeleton h-4 w-1/3 rounded-xs" />
                      <div className="skeleton h-3 w-2/3 rounded-xs" />
                    </div>
                  ))}
                </div>
              ) : items.length === 0 ? (
                <div className="panel px-6 py-12">
                  <p className="text-[15px] font-medium">{t.dash.noResults}</p>
                  <p className="mt-1 text-[14px] text-muted">{t.dash.noResultsSub}</p>
                  {(q || topic) && (
                    <button
                      className="btn btn-secondary mt-5"
                      onClick={() => {
                        setQuery('');
                        navigate(memoriesHref(null, status));
                      }}
                    >
                      {t.dash.clearFilters}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <ul className="panel divide-y divide-line overflow-hidden">
                    {items.map((m) => (
                      <MemoryRow
                        key={m.id}
                        m={m}
                        query={q}
                        selected={selected === m.id}
                        expanded={!wide && selected === m.id}
                        onSelect={() => setSelected((s) => (!wide && s === m.id ? null : m.id))}
                      >
                        <MemoryDetail m={m} query={q} onDelete={setToDelete} inline />
                      </MemoryRow>
                    ))}
                  </ul>
                  {cursor && (
                    <div className="mt-4 flex justify-center">
                      <button className="btn btn-secondary" onClick={loadMore} disabled={loadingMore}>
                        {loadingMore && <Spinner />}
                        {t.dash.loadMore}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
            {wide && current && (
              <aside className="sticky top-10 self-start" aria-label={t.dash.detail}>
                <MemoryDetail m={current} query={q} onDelete={setToDelete} />
              </aside>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t.dash.deleteTitle}
        body={
          <>
            <span className="mb-2 block font-medium text-ink">{toDelete ? quote(toDelete.title, lang) : ''}</span>
            {t.dash.deleteBody}
          </>
        }
        confirmLabel={t.dash.confirmDelete}
        cancelLabel={t.dash.cancel}
        busy={busy}
        onConfirm={confirmDelete}
        onClose={() => setToDelete(null)}
      />
    </div>
  );
}

function Chip({ href, active, label, count, mono }: { href: string; active: boolean; label: string; count?: number; mono?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cx(
        'flex h-8 shrink-0 items-center gap-2 rounded-sm border px-2.5 text-[13px] transition-colors',
        active ? 'border-ink bg-ink text-white' : 'border-line-strong bg-surface text-ink-2 hover:bg-hover',
      )}
    >
      <span className={cx(mono && 'font-mono text-[12.5px]')}>{label}</span>
      {count !== undefined && <span className={cx('tnum font-mono text-[12px]', active ? 'text-white/70' : 'text-muted')}>{count}</span>}
    </Link>
  );
}

function EmptyAccount() {
  const { t } = useI18n();
  return (
    <div className="panel mt-8 grid gap-8 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <h2 className="text-[18px] font-semibold">{t.dash.empty}</h2>
        <p className="mt-2 max-w-[420px] text-[14px] leading-[1.7] text-ink-2">{t.dash.emptySub}</p>
        <Link href="/tokens?new=1" className="btn btn-primary mt-6">
          <Icon name="plus" />
          {t.dash.emptyCta}
        </Link>
        <p className="mt-3 text-[13px] text-muted">{t.dash.emptyHint}</p>
      </div>
      <ol className="space-y-3 border-line text-[14px] text-ink-2 md:border-l md:pl-8">
        {t.dash.emptySteps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span className="tnum w-5 shrink-0 font-mono text-[12px] leading-[22px] text-muted">{String(i + 1).padStart(2, '0')}</span>
            <span className="leading-[22px]">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
