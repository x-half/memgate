import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { ConfirmDialog, Segmented, Spinner, useOverflowFade, useToast } from '../components/ui';
import { formatDate, quote, relativeTime, useI18n } from '../i18n';
import { api, cx, Link, useApp, type Memory, type Stats } from '../lib';

interface TopicRow {
  topic: string;
  count: number;
  updated_at: number;
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

function ExportMenu() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-secondary h-10" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="download" size={17} />
        <span>{t.dash.export}</span>
      </button>
      {open && (
        <div role="menu" className="animate-scale-in absolute right-0 z-30 mt-2 w-52 origin-top-right rounded-2xl border border-hairline bg-white p-1.5" style={{ boxShadow: 'var(--shadow-lift)' }}>
          {[
            { href: '/api/export?format=json', label: t.dash.exportJson, ext: 'JSON' },
            { href: '/api/export?format=md', label: t.dash.exportMd, ext: 'MD' },
          ].map((o) => (
            <a key={o.href} role="menuitem" href={o.href} onClick={() => setOpen(false)} className="flex items-center justify-between rounded-xl px-3 py-2.5 text-[14px] hover:bg-ivory">
              {o.label}
              <span className="font-mono text-[12px] text-muted">{o.ext}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function MemoryCard({ m, onDelete, onTopic, query }: { m: Memory; onDelete: (m: Memory) => void; onTopic: (topic: string) => void; query: string }) {
  const { t, lang } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const long = m.content.length > 280 || m.content.split('\n').length > 5;
  return (
    <article className="card group animate-fade-up p-5 transition-shadow duration-300 hover:shadow-[var(--shadow-lift)]">
      <div className="flex items-start gap-3">
        <h3 className="min-w-0 flex-1 text-[17px] leading-snug font-semibold tracking-tight break-words">
          <Highlight text={m.title} query={query} />
        </h3>
        {m.status === 'archived' && (
          <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-ivory px-2.5 text-[13px] font-medium text-muted">
            <Icon name="archive" size={12} />
            {t.dash.archived}
          </span>
        )}
        <button
          onClick={() => onDelete(m)}
          className="-mt-1.5 -mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
          aria-label={t.dash.delete}
          title={t.dash.delete}
        >
          <Icon name="trash" size={17} />
        </button>
      </div>
      <p className={cx('mt-2 text-[15px] leading-[1.7] break-words whitespace-pre-wrap text-ink-2', !expanded && long && 'line-clamp-4')}>
        <Highlight text={m.content} query={query} />
      </p>
      {long && (
        <button onClick={() => setExpanded((e) => !e)} className="mt-1.5 text-[13px] font-medium text-accent hover:underline">
          {expanded ? t.dash.less : t.dash.more}
        </button>
      )}
      {m.archived_reason && (
        <p className="mt-3 rounded-xl bg-ivory px-3 py-2 text-[13px] text-muted">
          {t.dash.archivedReason}
          {m.archived_reason}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px] leading-[1.6] text-muted">
        <button
          onClick={() => onTopic(m.topic)}
          className="inline-flex h-6 items-center rounded-full bg-accent-soft px-2.5 font-mono text-[12px] font-medium text-accent-ink transition-colors hover:bg-[#dbeafc]"
          title={m.topic}
        >
          {m.topic}
        </button>
        <span aria-hidden="true">·</span>
        <span className="font-medium text-ink-2">{t.dash.via(m.source_agent)}</span>
        <span aria-hidden="true">·</span>
        <span title={formatDate(m.updated_at, lang, true)}>{relativeTime(m.updated_at, lang)}</span>
        {m.tags.length > 0 && (
          <span className="flex flex-wrap gap-1.5">
            {m.tags.map((tag) => (
              <span key={tag} className="chip">
                #{tag}
              </span>
            ))}
          </span>
        )}
      </div>
    </article>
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
          <mark key={i} className="rounded bg-[#fff3c4] px-0.5 text-ink">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function Dashboard() {
  const { t, lang } = useI18n();
  const chips = useOverflowFade<HTMLElement>();
  const { refresh } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [topic, setTopic] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 250);
  const [topics, setTopics] = useState<{ active: TopicRow[]; archived: TopicRow[]; stats: Stats } | null>(null);
  const [items, setItems] = useState<Memory[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [toDelete, setToDelete] = useState<Memory | null>(null);
  const [busy, setBusy] = useState(false);

  const loadTopics = useCallback(async () => {
    const r = await api<{ topics: TopicRow[]; archivedTopics: TopicRow[]; stats: Stats }>('/topics');
    setTopics({ active: r.topics, archived: r.archivedTopics, stats: r.stats });
  }, []);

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
    loadTopics().catch(() => setError(true));
  }, [loadTopics]);
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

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
      setToDelete(null);
      toast(t.dash.deleted);
      loadTopics();
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const topicList = status === 'active' ? topics?.active : topics?.archived;
  const total = topicList?.reduce((n, r) => n + r.count, 0) ?? 0;
  const stats = topics?.stats;
  const isEmptyAccount = stats && stats.active === 0 && stats.archived === 0;

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-[30px] font-semibold tracking-[-0.025em] sm:text-[34px]">{t.dash.title}</h1>
          <p className="mt-1.5 text-[14px] text-muted">{stats ? t.dash.stats(stats.active, stats.topics, stats.archived) : '\u00a0'}</p>
          <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-[1.6] text-muted">
            <Icon name="lock" size={14} className="mt-[3px] shrink-0" />
            <span>{t.app.readOnly}</span>
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <label className="relative flex-1 sm:w-[300px] sm:flex-none">
            <span className="sr-only">{t.dash.search}</span>
            <Icon name="search" size={17} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" />
            <input className="input rounded-full pl-10" placeholder={t.dash.search} value={query} onChange={(e) => setQuery(e.target.value)} type="search" />
          </label>
          <ExportMenu />
        </div>
      </div>

      {isEmptyAccount ? (
        <EmptyAccount />
      ) : (
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-8">
          {/* Topics */}
          <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
            <Segmented
              value={status}
              onChange={(v) => {
                setStatus(v);
                setTopic(null);
              }}
              options={[
                { value: 'active', label: t.dash.active },
                { value: 'archived', label: `${t.dash.archived}${stats?.archived ? ` · ${stats.archived}` : ''}` },
              ]}
            />
            <p className="mt-6 mb-2 hidden px-3 text-[13px] font-semibold text-muted lg:block">{t.dash.topics}</p>
            <nav ref={chips.ref} className={cx('no-scrollbar -mx-5 mt-4 flex gap-1.5 overflow-x-auto px-5 py-1 lg:mx-0 lg:py-0 lg:mt-0 lg:flex-col lg:gap-0.5 lg:px-0', chips.fade && 'max-lg:fade-x')}>
              <TopicButton label={t.dash.all} count={total} active={topic === null} onClick={() => setTopic(null)} />
              {topicList?.map((r) => (
                <TopicButton key={r.topic} label={r.topic} count={r.count} active={topic === r.topic} onClick={() => setTopic(r.topic)} mono />
              ))}
              {!topicList && [0, 1, 2].map((i) => <div key={i} className="skeleton h-9 w-28 shrink-0 rounded-xl lg:w-full" />)}
            </nav>
          </aside>

          {/* List */}
          <section aria-live="polite" className="min-w-0">
            {error ? (
              <div className="card flex flex-col items-center p-10 text-center">
                <p className="text-[15px] text-muted">{t.common.error}</p>
                <button
                  className="btn btn-secondary mt-4"
                  onClick={() => {
                    load();
                    loadTopics().catch(() => setError(true));
                  }}
                >
                  {t.common.retry}
                </button>
              </div>
            ) : items === null ? (
              <div className="space-y-4">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="skeleton h-32 rounded-[20px]" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="card flex flex-col items-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ivory text-muted">
                  <Icon name="search" size={22} />
                </div>
                <p className="mt-4 text-[17px] font-semibold">{t.dash.noResults}</p>
                <p className="mt-1 text-[14px] text-muted">{t.dash.noResultsSub}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {items.map((m) => (
                  <MemoryCard key={m.id} m={m} onDelete={setToDelete} onTopic={setTopic} query={q} />
                ))}
                {cursor && (
                  <div className="flex justify-center pt-2">
                    <button className="btn btn-secondary" onClick={loadMore} disabled={loadingMore}>
                      {loadingMore && <Spinner />}
                      {t.dash.loadMore}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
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

function TopicButton({ label, count, active, onClick, mono }: { label: string; count: number; active: boolean; onClick: () => void; mono?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        'flex h-9 shrink-0 items-center justify-between gap-3 rounded-xl px-3 text-left text-[14px] transition-colors lg:w-full',
        active ? 'bg-white font-semibold text-ink shadow-[0_1px_3px_rgba(0,0,0,0.08)] ring-1 ring-hairline' : 'text-ink-2 hover:bg-black/[0.04]',
      )}
    >
      <span className={cx('truncate', mono && 'font-mono text-[13px]')}>{label}</span>
      <span className={cx('text-[13px] tabular-nums', active ? 'text-accent-ink' : 'text-muted')}>{count}</span>
    </button>
  );
}

function EmptyAccount() {
  const { t } = useI18n();
  return (
    <div className="card mt-8 flex flex-col items-center px-6 py-16 text-center sm:py-20">
      <div className="relative flex h-16 w-16 items-center justify-center rounded-[20px] bg-accent-soft text-accent">
        <Icon name="brain" size={30} />
      </div>
      <h2 className="mt-6 text-[21px] font-semibold tracking-tight">{t.dash.empty}</h2>
      <p className="mt-2 max-w-[380px] text-[15px] leading-relaxed text-muted">{t.dash.emptySub}</p>
      <Link href="/tokens?new=1" className="btn btn-primary mt-7">
        <Icon name="plus" size={17} />
        {t.dash.emptyCta}
      </Link>
      <p className="mt-3 text-[13px] text-muted">{t.dash.emptyHint}</p>
    </div>
  );
}
