import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { AgentPrompt, CliSetup, ConfirmDialog, ConnectGuide, CopyButton, Modal, Spinner, UrlRow, useToast } from '../components/ui';
import { formatDate, relativeTime, useI18n } from '../i18n';
import { api, cx, mcpUrl, navigate, useApp, useLocation, type TokenInfo } from '../lib';

function KindLabel({ tk }: { tk: TokenInfo }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5 text-ink-2">
      <Icon name={tk.kind === 'oauth' ? 'globe' : 'key'} size={14} className="text-muted" />
      {tk.kind === 'oauth' ? t.tokens.oauth : t.tokens.bearer}
    </span>
  );
}

/** Which AIs used a credential, most recent first; the full list is in the tooltip. */
function UsedBy({ tk, className }: { tk: TokenInfo; className?: string }) {
  const { t, lang } = useI18n();
  const names = (tk.clients ?? []).map((c) => c.name);
  if (!names.length)
    return (
      <span className={cx('text-muted', className)} title={t.tokens.usedByNone} aria-label={t.tokens.usedByNone}>
        —
      </span>
    );
  const shown = names.slice(0, 3);
  const sep = lang === 'zh' ? '、' : ', ';
  return (
    <span className={cx('text-ink-2', className)} title={names.join(sep)}>
      {shown.join(sep)}
      {names.length > shown.length && <span className="tnum text-muted"> +{names.length - shown.length}</span>}
    </span>
  );
}

export function Tokens() {
  const { t, lang } = useI18n();
  const { config } = useApp();
  const toast = useToast();
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{
    token: string;
    info: TokenInfo;
  } | null>(null);
  const [toRevoke, setToRevoke] = useState<TokenInfo | null>(null);
  // The created token is shown once: closing is deliberate, and we check it was copied first.
  const [copiedOnce, setCopiedOnce] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const url = mcpUrl(config);
  const origin = url.replace(/\/mcp$/, '');
  const { search } = useLocation();
  useEffect(() => {
    // /tokens?new=1 (from the empty dashboard) opens the create dialog directly.
    if (new URLSearchParams(search).get('new') === '1') {
      setCreating(true);
      navigate('/tokens', true);
    }
  }, [search]);

  // Prefill the suggested name: one universal token is the expected setup.
  useEffect(() => {
    if (creating) setName((n) => n || t.tokens.namePlaceholder);
  }, [creating, t.tokens.namePlaceholder]);

  const load = useCallback(async () => {
    const r = await api<{ tokens: TokenInfo[] }>('/tokens');
    setTokens(r.tokens);
  }, []);
  useEffect(() => {
    load().catch(() => setError(t.common.error));
  }, [load, t.common.error]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ token: string; info: TokenInfo }>('/tokens', {
        method: 'POST',
        json: { name: name.trim() },
      });
      setCreated(r);
      setCopiedOnce(false);
      setConfirmClose(false);
      setName('');
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!toRevoke) return;
    setBusy(true);
    try {
      await api(`/tokens/${toRevoke.id}`, { method: 'DELETE' });
      setToRevoke(null);
      toast(t.tokens.revoked);
      load();
    } finally {
      setBusy(false);
    }
  };

  const closeCreate = () => {
    setCreating(false);
    setCreated(null);
    setConfirmClose(false);
    setError('');
  };
  const finishCreated = () => {
    if (!copiedOnce && !confirmClose) return setConfirmClose(true);
    closeCreate();
  };
  const markCopied = () => {
    setCopiedOnce(true);
    setConfirmClose(false);
  };

  const active = tokens?.filter((x) => x.revokedAt === null).length ?? 0;
  const meta = (tk: TokenInfo) => ({
    used: tk.lastUsedAt ? relativeTime(tk.lastUsedAt, lang) : t.tokens.never,
    created: formatDate(tk.createdAt, lang, false, true),
  });

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold">{t.tokens.title}</h1>
          <p className="mt-1 max-w-[560px] text-[14px] leading-[1.7] text-ink-2">{t.tokens.sub}</p>
        </div>
        <button className="btn btn-primary self-start sm:self-auto" onClick={() => setCreating(true)}>
          <Icon name="plus" />
          {t.tokens.create}
        </button>
      </div>

      {/* Local AI tools: memgate-cli signs in through the browser, so no token is copied. */}
      <section className="mt-8 grid gap-3 border-t border-line pt-6 md:grid-cols-[240px_minmax(0,1fr)] md:gap-8">
        <div>
          <h2 className="text-[14px] font-semibold">{t.tokens.localTitle}</h2>
          <p className="mt-1 text-[13px] leading-[1.6] text-muted">{t.tokens.localClients}</p>
        </div>
        <div className="min-w-0 max-w-[720px]">
          <CliSetup withTitle={false} />
        </div>
      </section>

      {/* Web AIs via OAuth: a plain section, not a card with an icon chip. */}
      <section className="mt-8 grid gap-3 border-t border-line pt-6 md:grid-cols-[240px_minmax(0,1fr)] md:gap-8">
        <div>
          <h2 className="text-[14px] font-semibold">{t.tokens.webTitle}</h2>
          <p className="mt-1 text-[13px] leading-[1.6] text-muted">{t.tokens.webClients}</p>
        </div>
        <div className="min-w-0">
          <p className="text-[14px] leading-[1.7] text-ink-2">{t.tokens.webSub}</p>
          <div className="mt-3 max-w-[720px]">
            <UrlRow url={url} />
          </div>
        </div>
      </section>

      {/* Copy-to-AI prompt (placeholder token; the created dialog fills in the real one). */}
      <section className="mt-8 grid gap-3 border-t border-line pt-6 md:grid-cols-[240px_minmax(0,1fr)] md:gap-8">
        <div>
          <h2 className="text-[14px] font-semibold">{t.tokens.promptTitle}</h2>
          <p className="mt-1 text-[13px] leading-[1.6] text-muted">{t.tokens.promptSub}</p>
        </div>
        <div className="min-w-0 max-w-[720px]">
          <AgentPrompt origin={origin} />
        </div>
      </section>

      <section className="mt-8 border-t border-line pt-6">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 className="text-[14px] font-semibold">{t.tokens.listTitle}</h2>
          {tokens && <p className="tnum text-[13px] text-muted">{t.tokens.activeCount(active, tokens.length)}</p>}
        </div>
        {error && !creating && <p className="mb-3 text-[13px] text-danger">{error}</p>}
        {tokens === null ? (
          <div className="panel divide-y divide-line">
            {[0, 1, 2].map((i) => (
              <div key={i} className="px-5 py-4">
                <div className="skeleton h-4 w-1/3 rounded-xs" />
              </div>
            ))}
          </div>
        ) : tokens.length === 0 ? (
          <div className="panel px-6 py-10">
            <p className="max-w-[420px] text-[14px] leading-[1.7] text-ink-2">{t.tokens.empty}</p>
            <button className="btn btn-primary mt-5" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              {t.tokens.create}
            </button>
          </div>
        ) : (
          <div className="panel overflow-hidden">
            {/* Desktop: a real table. */}
            <table className="hidden w-full text-left text-[13px] md:table">
              <thead>
                <tr className="border-b border-line bg-sunken/60 text-[12px] text-muted">
                  <th className="py-2.5 pl-5 font-medium">{t.tokens.name}</th>
                  <th className="px-3 py-2.5 font-medium">{t.tokens.usedBy}</th>
                  <th className="px-3 py-2.5 font-medium">{t.tokens.kind}</th>
                  <th className="px-3 py-2.5 font-medium">{t.tokens.prefix}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t.tokens.lastUsed}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t.tokens.created}</th>
                  <th className="py-2.5 pr-5 text-right font-medium">
                    <span className="sr-only">{t.tokens.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {tokens.map((tk) => {
                  const revoked = tk.revokedAt !== null;
                  const m = meta(tk);
                  return (
                    <tr key={tk.id} className={cx(revoked && 'text-muted')}>
                      <td className="max-w-[240px] py-3 pl-5">
                        <p className={cx('truncate text-[14px] font-medium', revoked ? 'text-muted line-through decoration-line-strong' : 'text-ink')}>{tk.name}</p>
                      </td>
                      <td className="max-w-[300px] px-3 py-3">
                        <UsedBy tk={tk} className="line-clamp-2 text-[13px]" />
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <KindLabel tk={tk} />
                      </td>
                      <td className="px-3 py-3 font-mono text-[12px] whitespace-nowrap text-ink-2">{tk.kind === 'bearer' ? `${tk.prefix}…` : '—'}</td>
                      <td className="tnum px-3 py-3 text-right whitespace-nowrap">{m.used}</td>
                      <td className="tnum px-3 py-3 text-right whitespace-nowrap">{m.created}</td>
                      <td className="py-3 pr-5 text-right whitespace-nowrap">
                        {revoked ? (
                          <span className="inline-flex items-center gap-1 text-[12px] text-muted">
                            <Icon name="x" size={14} />
                            {t.tokens.revoked}
                          </span>
                        ) : (
                          <button className="btn btn-sm btn-secondary hover:border-danger/40 hover:bg-danger-wash hover:text-danger" onClick={() => setToRevoke(tk)}>
                            {t.tokens.revoke}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {/* Mobile: stacked rows. */}
            <ul className="divide-y divide-line md:hidden">
              {tokens.map((tk) => {
                const revoked = tk.revokedAt !== null;
                const m = meta(tk);
                return (
                  <li key={tk.id} className="px-4 py-3">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className={cx('truncate text-[14px] font-medium', revoked && 'text-muted line-through decoration-line-strong')}>{tk.name}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                          <KindLabel tk={tk} />
                          {tk.kind === 'bearer' && <span className="font-mono text-ink-2">{tk.prefix}…</span>}
                        </p>
                        {!!tk.clients?.length && (
                          <p className="mt-1 text-[12px] text-muted">
                            {t.tokens.usedBy}
                            {lang === 'zh' ? '：' : ': '}
                            <UsedBy tk={tk} />
                          </p>
                        )}
                        <p className="tnum mt-1 text-[12px] text-muted">
                          <span className="whitespace-nowrap">
                            {t.tokens.lastUsed} {m.used}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="whitespace-nowrap">
                            {t.tokens.created} {m.created}
                          </span>
                        </p>
                      </div>
                      {revoked ? (
                        <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-[12px] text-muted">
                          <Icon name="x" size={14} />
                          {t.tokens.revoked}
                        </span>
                      ) : (
                        <button className="btn btn-sm btn-secondary shrink-0" onClick={() => setToRevoke(tk)}>
                          {t.tokens.revoke}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      {/* Create */}
      <Modal open={creating} onClose={created ? finishCreated : closeCreate} dismissible={!created} width={created ? 640 : 460} labelledBy="create-title">
        {!created ? (
          <form onSubmit={submit}>
            <h2 id="create-title" className="text-[18px] font-semibold">
              {t.tokens.createTitle}
            </h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-ink-2">{t.tokens.createSub}</p>
            <label className="mt-5 block">
              <span className="mb-1.5 block text-[13px] font-medium text-ink-2">{t.tokens.name}</span>
              <input
                className="input h-10 text-[16px] sm:text-[14px]"
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.tokens.namePlaceholder}
                autoFocus
              />
            </label>
            {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={closeCreate}>
                {t.dash.cancel}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
                {busy && <Spinner />}
                {t.tokens.createBtn}
              </button>
            </div>
          </form>
        ) : (
          <div>
            <h2 id="create-title" className="flex items-center gap-2 text-[18px] font-semibold">
              <Icon name="check" size={18} className="text-ok" />
              {t.tokens.createdTitle}
            </h2>
            <div className="mt-4 flex items-start gap-2 rounded-md bg-warn-wash px-3 py-2.5 text-[13px] leading-[1.6] text-warn-ink">
              <Icon name="alert" className="mt-0.5 shrink-0" />
              <span>{t.tokens.once}</span>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-md border border-line-strong bg-surface py-1.5 pr-1.5 pl-3">
              <code className="min-w-0 flex-1 font-mono text-[13px] break-all" data-testid="new-token">
                {created.token}
              </code>
              <CopyButton text={created.token} onCopied={markCopied} />
            </div>
            <AgentPrompt origin={origin} token={created.token} onCopied={markCopied} className="mt-5" />
            <details className="group mt-5">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-ink-2 hover:text-ink">
                <Icon name="chevronRight" size={14} className="text-muted transition-transform group-open:rotate-90" />
                {t.connect.manual}
              </summary>
              <div className="mt-3">
                <ConnectGuide url={url} token={created.token} compact filled onCopied={markCopied} />
              </div>
            </details>
            {confirmClose ? (
              <div className="mt-6 rounded-md bg-warn-wash p-4" role="alert">
                <p className="text-[14px] leading-[1.6] text-warn-ink">{t.tokens.notCopied}</p>
                <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button className="btn btn-secondary w-full sm:w-auto" onClick={closeCreate}>
                    {t.tokens.closeAnyway}
                  </button>
                  <button className="btn btn-primary w-full sm:w-auto" onClick={() => setConfirmClose(false)} data-autofocus>
                    {t.tokens.backToCopy}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-6 flex justify-end">
                <button className="btn btn-primary w-full sm:w-auto" onClick={finishCreated}>
                  {t.tokens.done}
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={toRevoke !== null}
        danger
        title={toRevoke?.kind === 'oauth' ? t.tokens.revokeOAuthTitle : t.tokens.revokeTitle}
        body={
          <>
            <span className="mb-2 block font-medium text-ink">{toRevoke?.name}</span>
            {t.tokens.revokeBody}
          </>
        }
        confirmLabel={t.tokens.confirmRevoke}
        cancelLabel={t.dash.cancel}
        busy={busy}
        onConfirm={revoke}
        onClose={() => setToRevoke(null)}
      />
    </div>
  );
}
