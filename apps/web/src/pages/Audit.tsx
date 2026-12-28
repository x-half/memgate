import { useCallback, useEffect, useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Spinner } from '../components/ui';
import { quote, useI18n, type Lang } from '../i18n';
import { api, cx, type AuditEvent } from '../lib';

const ICON: Record<string, { icon: IconName; tone: string }> = {
  create: { icon: 'plus', tone: 'bg-accent-soft text-accent-ink' },
  update: { icon: 'pen', tone: 'bg-accent-soft text-accent-ink' },
  archive: { icon: 'archive', tone: 'bg-ivory text-ink-2' },
  delete_by_user: { icon: 'trash', tone: 'bg-danger-soft text-danger' },
  token_create: { icon: 'key', tone: 'bg-ivory text-ink-2' },
  token_revoke: { icon: 'x', tone: 'bg-ivory text-ink-2' },
  oauth_grant: { icon: 'globe', tone: 'bg-accent-soft text-accent-ink' },
  oauth_ended: { icon: 'x', tone: 'bg-ivory text-ink-2' },
};

function kindOf(e: AuditEvent): string {
  if (e.action === 'upsert') return (e.detail?.op as string) === 'update' ? 'update' : 'create';
  return e.action;
}

function dayLabel(ms: number, lang: Lang, today: string, yesterday: string) {
  const d = new Date(ms);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return today;
  if (diff === 1) return yesterday;
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { year: 'numeric', month: lang === 'zh' ? 'long' : 'short', day: 'numeric', weekday: 'short' }).format(d);
}

export function Audit() {
  const { t, lang } = useI18n();
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async (c?: string) => {
    const r = await api<{ events: AuditEvent[]; nextCursor: string | null }>(`/audit?limit=50${c ? `&cursor=${encodeURIComponent(c)}` : ''}`);
    setEvents((prev) => (c ? [...(prev ?? []), ...r.events] : r.events));
    setCursor(r.nextCursor);
  }, []);
  useEffect(() => {
    load().catch(() => setError(true));
  }, [load]);

  const groups: { label: string; items: AuditEvent[] }[] = [];
  for (const e of events ?? []) {
    const label = dayLabel(e.createdAt, lang, t.audit.today, t.audit.yesterday);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(e);
    else groups.push({ label, items: [e] });
  }

  return (
    <div>
      <h1 className="font-display text-[30px] font-semibold tracking-[-0.025em] sm:text-[34px]">{t.audit.title}</h1>
      <p className="mt-1.5 max-w-[760px] text-[14px] leading-relaxed text-muted">
        {t.audit.sub}
        {lang === 'en' ? ' ' : ''}
        {t.audit.retention}
      </p>

      <div className="mt-8">
        {error ? (
          <div className="card p-8 text-center text-[15px] text-muted">{t.common.error}</div>
        ) : events === null ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-16 rounded-2xl" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="card flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ivory text-muted">
              <Icon name="clock" size={22} />
            </div>
            <p className="mt-4 text-[15px] text-muted">{t.audit.empty}</p>
          </div>
        ) : (
          <div className="space-y-9">
            {groups.map((g) => (
              <section key={g.label}>
                <h2 className="mb-3 text-[13px] font-semibold text-muted">{g.label}</h2>
                <ol className="card overflow-hidden">
                  {g.items.map((e, i) => {
                    const k = kindOf(e);
                    const meta = ICON[k] ?? { icon: 'clock' as IconName, tone: 'bg-ivory text-ink-2' };
                    const title = typeof e.detail?.title === 'string' ? e.detail.title : typeof e.detail?.name === 'string' ? e.detail.name : null;
                    const topic = typeof e.detail?.topic === 'string' ? e.detail.topic : null;
                    const reason = typeof e.detail?.reason === 'string' ? e.detail.reason : null;
                    const sentence = (t.audit.actions[k] ?? ((c: string) => `${c} · ${e.action}`))(e.clientName);
                    return (
                      <li key={e.id} className={cx('relative flex gap-4 px-5 py-4 sm:px-6', i > 0 && 'border-t border-hairline')}>
                        <div className={cx('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full', meta.tone)}>
                          <Icon name={meta.icon} size={16} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[14.5px] leading-snug">
                            <span className="text-ink">{sentence}</span>
                            {title && (
                              <span className="font-semibold text-ink">
                                {lang === 'en' ? ' ' : ''}
                                {quote(title, lang)}
                              </span>
                            )}
                          </p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
                            <time dateTime={new Date(e.createdAt).toISOString()}>
                              {new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit' }).format(e.createdAt)}
                            </time>
                            {topic && <span className="font-mono text-[12.5px] text-accent-ink">{topic}</span>}
                          </p>
                          {reason && (
                            <p className="mt-1.5 text-[13px] leading-[1.6] text-muted">
                              {t.audit.reason}
                              {reason}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
            {cursor && (
              <div className="flex justify-center">
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    await load(cursor).finally(() => setBusy(false));
                  }}
                >
                  {busy && <Spinner />}
                  {t.audit.loadMore}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
