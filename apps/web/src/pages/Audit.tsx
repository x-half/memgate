import { useCallback, useEffect, useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Spinner } from '../components/ui';
import { quote, useI18n, type Lang } from '../i18n';
import { api, cx, isUnknownSource, type AuditEvent } from '../lib';

/** One small monochrome glyph per action; the sentence carries the meaning, color only reinforces deletes. */
const ICON: Record<string, IconName> = {
  create: 'plus',
  update: 'pen',
  archive: 'archive',
  delete_by_user: 'trash',
  token_create: 'key',
  token_revoke: 'x',
  cli_login: 'key',
  cli_logout: 'x',
  oauth_grant: 'globe',
  oauth_ended: 'x',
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

  const fmtTime = (ms: number) => new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);

  return (
    <div>
      <h1 className="text-[22px] font-semibold">{t.audit.title}</h1>
      <p className="mt-1 max-w-[720px] text-[14px] leading-[1.7] text-pretty text-ink-2">
        {t.audit.sub}
        {lang === 'en' ? ' ' : ''}
        <span className="whitespace-nowrap text-muted">{t.audit.retention}</span>
      </p>

      <div className="mt-8">
        {error ? (
          <div className="panel px-6 py-10 text-[14px] text-ink-2">{t.common.error}</div>
        ) : events === null ? (
          <div className="panel divide-y divide-line">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-5 py-4">
                <div className="skeleton h-4 w-1/2 rounded-xs" />
              </div>
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="panel px-6 py-10 text-[14px] text-ink-2">{t.audit.empty}</div>
        ) : (
          <div className="space-y-8">
            {groups.map((g) => (
              <section key={g.label}>
                <h2 className="tnum sticky top-12 z-10 -mx-1 mb-2 flex items-baseline justify-between bg-paper px-1 py-1.5 text-[13px] font-semibold text-ink lg:top-0">
                  {g.label}
                  <span className="text-[12px] font-normal text-muted">{t.audit.count(g.items.length)}</span>
                </h2>
                <ol className="panel divide-y divide-line">
                  {g.items.map((e) => {
                    const k = kindOf(e);
                    const icon = ICON[k] ?? 'clock';
                    const title = typeof e.detail?.title === 'string' ? e.detail.title : typeof e.detail?.name === 'string' ? e.detail.name : null;
                    const topic = typeof e.detail?.topic === 'string' ? e.detail.topic : null;
                    const reason = typeof e.detail?.reason === 'string' ? e.detail.reason : null;
                    const sentence = (t.audit.actions[k] ?? ((c: string) => `${c} · ${e.action}`))(isUnknownSource(e.clientName) ? t.dash.unknownSource : e.clientName);
                    return (
                      <li key={e.id} className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:grid-cols-[52px_minmax(0,1fr)_auto] sm:px-5">
                        <time dateTime={new Date(e.createdAt).toISOString()} className="tnum pt-px font-mono text-[12px] leading-[22px] text-muted">
                          {fmtTime(e.createdAt)}
                        </time>
                        <div className="min-w-0">
                          <p className="flex items-start gap-2 text-[14px] leading-[22px]">
                            <Icon name={icon} size={14} className={cx('mt-1 shrink-0', k === 'delete_by_user' ? 'text-danger' : 'text-muted')} />
                            <span className="min-w-0">
                              <span className="text-ink-2">{sentence}</span>
                              {title && (
                                <span className="font-medium break-words text-ink">
                                  {lang === 'en' ? ' ' : ''}
                                  {quote(title, lang)}
                                </span>
                              )}
                            </span>
                          </p>
                          {reason && (
                            <p className="mt-1 pl-[22px] text-[13px] leading-[1.6] text-muted">
                              {t.audit.reason}
                              {reason}
                            </p>
                          )}
                          {topic && <p className="mt-1 pl-[22px] font-mono text-[12px] text-ink-2 sm:hidden">{topic}</p>}
                        </div>
                        <span className="hidden max-w-[180px] truncate pt-px text-right font-mono text-[12px] leading-[22px] text-ink-2 sm:block">{topic ?? ''}</span>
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
