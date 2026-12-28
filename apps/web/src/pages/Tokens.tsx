import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { ConfirmDialog, ConnectGuide, CopyButton, Modal, Spinner, UrlRow, useToast } from '../components/ui';
import { formatDate, relativeTime, useI18n } from '../i18n';
import { api, cx, mcpUrl, navigate, useApp, useLocation, type TokenInfo } from '../lib';

export function Tokens() {
  const { t, lang } = useI18n();
  const { config } = useApp();
  const toast = useToast();
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ token: string; info: TokenInfo } | null>(null);
  const [toRevoke, setToRevoke] = useState<TokenInfo | null>(null);
  // The created token is shown once: closing is deliberate, and we check it was copied first.
  const [copiedOnce, setCopiedOnce] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const url = mcpUrl(config);
  const { search } = useLocation();
  useEffect(() => {
    // /tokens?new=1 (from the empty dashboard) opens the create dialog directly.
    if (new URLSearchParams(search).get('new') === '1') {
      setCreating(true);
      navigate('/tokens', true);
    }
  }, [search]);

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
      const r = await api<{ token: string; info: TokenInfo }>('/tokens', { method: 'POST', json: { name: name.trim() } });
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

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-[30px] font-semibold tracking-[-0.025em] sm:text-[34px]">{t.tokens.title}</h1>
          <p className="mt-1.5 max-w-[560px] text-[14px] leading-relaxed text-muted">{t.tokens.sub}</p>
        </div>
        <button className="btn btn-primary self-start sm:self-auto" onClick={() => setCreating(true)}>
          <Icon name="plus" size={17} />
          {t.tokens.create}
        </button>
      </div>

      {/* Web AIs via OAuth */}
      <div className="card mt-8 p-5 sm:p-6">
        <div className="flex items-start gap-4">
          <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink sm:flex">
            <Icon name="globe" size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold tracking-tight">{t.tokens.webTitle}</h2>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">{t.tokens.webSub}</p>
            <div className="mt-4">
              <UrlRow url={url} />
            </div>
          </div>
        </div>
      </div>

      {/* List */}
      <h2 className="mt-10 mb-3 text-[13px] font-semibold text-muted">{t.tokens.listTitle}</h2>
      {tokens === null ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="skeleton h-20 rounded-[20px]" />
          ))}
        </div>
      ) : tokens.length === 0 ? (
        <div className="card flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-ivory text-muted">
            <Icon name="key" size={22} />
          </div>
          <p className="mt-4 max-w-[340px] text-[15px] leading-relaxed text-muted">{t.tokens.empty}</p>
          <button className="btn btn-primary mt-6" onClick={() => setCreating(true)}>
            <Icon name="plus" size={17} />
            {t.tokens.create}
          </button>
        </div>
      ) : (
        <ul className="card divide-y divide-hairline overflow-hidden">
          {tokens.map((tk) => {
            const revoked = tk.revokedAt !== null;
            return (
              <li key={tk.id} className={cx('flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:gap-5 sm:px-6', revoked && 'bg-pearl/60')}>
                <div className="flex min-w-0 flex-1 items-start gap-3.5">
                  <div className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', revoked ? 'bg-ivory text-muted' : tk.kind === 'oauth' ? 'bg-accent-soft text-accent-ink' : 'bg-ivory text-ink-2')}>
                    <Icon name={tk.kind === 'oauth' ? 'globe' : 'key'} size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cx('truncate text-[15px] font-semibold', revoked && 'text-muted line-through decoration-black/20')}>{tk.name}</p>
                      <span className={cx('chip', tk.kind === 'oauth' && 'bg-accent-soft text-accent-ink')}>{tk.kind === 'oauth' ? t.tokens.oauth : t.tokens.bearer}</span>
                      {revoked && <span className="chip text-muted">{t.tokens.revoked}</span>}
                    </div>
                    <p className="mt-1 text-[13px] leading-[1.6] text-muted">
                      {[
                        tk.kind === 'bearer' ? <span key="p" className="font-mono text-ink-2">{tk.prefix}…</span> : null,
                        <span key="u">{tk.lastUsedAt ? `${t.tokens.lastUsed} ${relativeTime(tk.lastUsedAt, lang)}` : t.tokens.never}</span>,
                        tk.lastClient && tk.lastClient !== tk.name ? <span key="c" className="text-ink-2">{tk.lastClient}</span> : null,
                        <span key="d">
                          {t.tokens.created} {formatDate(tk.createdAt, lang, false, true)}
                        </span>,
                      ]
                        .filter(Boolean)
                        .map((el, i) => (
                          <Fragment key={i}>
                            {i > 0 && <span aria-hidden="true"> · </span>}
                            <span className="whitespace-nowrap">{el}</span>
                          </Fragment>
                        ))}
                    </p>
                  </div>
                </div>
                {!revoked && (
                  <button className="btn btn-sm btn-secondary ml-[54px] self-start text-ink-2 hover:border-danger/20 hover:bg-danger-soft hover:text-danger sm:ml-0 sm:self-auto" onClick={() => setToRevoke(tk)}>
                    {t.tokens.revoke}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Create */}
      <Modal open={creating} onClose={created ? finishCreated : closeCreate} dismissible={!created} width={created ? 640 : 460} labelledBy="create-title">
        {!created ? (
          <form onSubmit={submit}>
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-ivory text-ink-2">
              <Icon name="key" size={20} />
            </div>
            <h2 id="create-title" className="font-display text-[21px] font-semibold tracking-tight">
              {t.tokens.createTitle}
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">{t.tokens.createSub}</p>
            <label className="mt-6 block">
              <span className="sr-only">{t.tokens.name}</span>
              <input className="input h-11" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} placeholder={t.tokens.namePlaceholder} autoFocus />
            </label>
            {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
            <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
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
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-ok/10 text-ok">
              <Icon name="check" size={22} />
            </div>
            <h2 id="create-title" className="font-display text-[21px] font-semibold tracking-tight">
              {t.tokens.createdTitle}
            </h2>
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#ffe2c2] bg-[#fff6ec] px-3.5 py-3 text-[13.5px] leading-relaxed text-[#8a3d00]">
              <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
              <span>{t.tokens.once}</span>
            </div>
            <div className="mt-4 flex items-center gap-2 rounded-2xl border border-hairline bg-[#fafafc] py-2 pr-2 pl-4">
              <code className="min-w-0 flex-1 font-mono text-[13px] break-all" data-testid="new-token">
                {created.token}
              </code>
              <CopyButton text={created.token} onCopied={markCopied} />
            </div>
            <h3 className="mt-7 mb-3 text-[13px] font-semibold text-muted">{t.tokens.configTitle}</h3>
            <ConnectGuide url={url} token={created.token} compact filled onCopied={markCopied} />
            {confirmClose ? (
              <div className="mt-7 rounded-2xl border border-[#ffe2c2] bg-[#fff6ec] p-4" role="alert">
                <p className="text-[14px] leading-relaxed text-[#8a3d00]">{t.tokens.notCopied}</p>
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
              <div className="mt-7 flex justify-end">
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
