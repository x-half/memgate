import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { buildAgentPrompt, buildShortPrompt, isRealToken, type PromptKind } from '../agentPrompt';
import { useI18n } from '../i18n';
import { cx } from '../lib';
import { Icon } from './Icon';

// ---------------------------------------------------------------------------
// Modal

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog with a focus trap; the app root is made inert while it is open. `dismissible={false}`
 * ignores backdrop clicks and Escape (used where closing by accident would lose something,
 * such as a token that is shown only once).
 */
export function Modal({
  open,
  onClose,
  children,
  width = 480,
  labelledBy,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  labelledBy?: string;
  dismissible?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dismissRef = useRef(dismissible);
  dismissRef.current = dismissible;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dismissRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) {
        e.preventDefault();
        panel.current.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    const first = panel.current?.querySelector<HTMLElement>('input, button[data-autofocus], textarea');
    (first ?? panel.current)?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      root?.removeAttribute('inert');
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" role="presentation">
      <div className="animate-fade-in absolute inset-0 bg-[rgb(28_27_25/0.32)]" onClick={() => dismissible && onClose()} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="animate-rise-in relative max-h-[92vh] w-full overflow-y-auto rounded-t-xl border border-line bg-surface p-6 outline-none sm:rounded-xl"
        style={{ maxWidth: width, boxShadow: 'var(--shadow-float)' }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
  confirmDisabled?: boolean;
}) {
  return (
    <Modal open={props.open} onClose={props.onClose} width={440} labelledBy="confirm-title">
      <h2 id="confirm-title" className="flex items-center gap-2 text-[18px] font-semibold">
        {props.danger && <Icon name="alert" size={18} className="shrink-0 text-danger" />}
        {props.title}
      </h2>
      <div className="mt-2 text-[14px] leading-[1.7] text-ink-2">{props.body}</div>
      {props.children}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button className="btn btn-secondary" onClick={props.onClose} data-autofocus>
          {props.cancelLabel}
        </button>
        <button className={cx('btn', props.danger ? 'btn-danger' : 'btn-primary')} onClick={props.onConfirm} disabled={props.busy || props.confirmDisabled}>
          {props.busy && <Spinner />}
          {props.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx('animate-spin', className)} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Copy

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }, []);
  return { copied, copy };
}

export function CopyButton({ text, className, label, onCopied }: { text: string; className?: string; label?: boolean; onCopied?: () => void }) {
  const { t } = useI18n();
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => {
        copy(text);
        onCopied?.();
      }}
      className={cx(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm border px-2 text-[12px] font-medium transition-colors',
        copied ? 'border-ok/30 bg-surface text-ok' : 'border-line-strong bg-surface text-ink-2 hover:bg-hover hover:text-ink',
        className,
      )}
      aria-label={label === false ? (copied ? t.tokens.copied : t.tokens.copy) : undefined}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
      <span aria-live="polite" className={cx(label === false && 'sr-only')}>
        {copied ? t.tokens.copied : t.tokens.copy}
      </span>
    </button>
  );
}

/** Code snippet. `wrap` breaks long lines (token snippets must be fully visible) and caps the height. */
export function CodeBlock({ code, lang, wrap, onCopied }: { code: string; lang?: string; wrap?: boolean; onCopied?: () => void }) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-sunken">
      <div className="flex h-10 items-center justify-between border-b border-line pr-1.5 pl-3">
        <span className="font-mono text-[12px] text-muted">{lang ?? ''}</span>
        <CopyButton text={code} onCopied={onCopied} />
      </div>
      <pre
        className={cx(
          'px-3 py-3 font-mono text-[12.5px] leading-[1.7] text-ink',
          wrap ? 'max-h-[240px] overflow-y-auto break-all whitespace-pre-wrap' : 'overflow-x-auto whitespace-pre max-sm:break-all max-sm:whitespace-pre-wrap',
        )}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Horizontal overflow: fade the edges only while the row actually scrolls.

export function useOverflowFade<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [fade, setFade] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setFade(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  return { ref, fade };
}

// ---------------------------------------------------------------------------
// Segmented control

/**
 * Segmented control: plain toggle buttons with aria-pressed (it switches content in place; it is
 * not a full ARIA tablist). One row; when it overflows it scrolls with an edge fade.
 */
export function Segmented<T extends string>({ value, options, onChange, className, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string; label?: string }) {
  const { ref, fade } = useOverflowFade<HTMLDivElement>();
  return (
    <div className={cx('max-w-full', className)}>
      <div ref={ref} className={cx('no-scrollbar inline-flex max-w-full overflow-x-auto rounded-sm border border-line bg-sunken p-0.5', fade && 'fade-x')} role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={cx(
              'h-7 shrink-0 rounded-xs px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150',
              o.value === value ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--color-line-strong)]' : 'text-muted hover:text-ink',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Language toggle (same look as Segmented)

export function LangToggle({ className }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={cx('inline-flex h-8 items-center rounded-sm border border-line bg-sunken p-0.5 text-[12px] font-medium', className)} role="group" aria-label={t.common.lang}>
      {(['zh', 'en'] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          lang={l === 'zh' ? 'zh-CN' : 'en'}
          className={cx('h-[26px] min-w-[32px] rounded-xs px-1.5 transition-colors', lang === l ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--color-line-strong)]' : 'text-muted hover:text-ink')}
        >
          {l === 'zh' ? '中' : 'EN'}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toasts

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; id: number } | null>(null);
  const show = useCallback((text: string) => setMsg({ text, id: Date.now() }), []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2400);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <div key={msg.id} className="animate-rise-in pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4" role="status" aria-live="polite">
          <div className="flex items-center gap-2 rounded-md bg-ink px-3.5 py-2.5 text-[14px] text-white" style={{ boxShadow: 'var(--shadow-float)' }}>
            <Icon name="check" size={16} className="text-[#9fd3ad]" />
            {msg.text}
          </div>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// Connection snippets

export type ClientKey = 'claude-ai' | 'chatgpt' | 'claude-code' | 'cursor' | 'codex' | 'cli';

export function snippets(url: string, token: string) {
  return {
    'claude-code': { lang: 'shell', code: `claude mcp add --transport http memgate ${url} \\\n  --header "Authorization: Bearer ${token}"` },
    cursor: {
      lang: '~/.cursor/mcp.json',
      code: JSON.stringify({ mcpServers: { memgate: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    },
    codex: {
      lang: '~/.codex/config.toml',
      code: `[mcp_servers.memgate]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
    },
    cli: isRealToken(token)
      ? {
          lang: 'mcp.json (stdio)',
          code: JSON.stringify({ mcpServers: { memgate: { command: 'npx', args: ['-y', 'memgate-cli'], env: { MEMGATE_TOKEN: token, MEMGATE_URL: url } } } }, null, 2),
        }
      : {
          // After `npx memgate-cli login` the bridge reads the stored sign-in: no token in the file.
          lang: 'mcp.json (stdio)',
          code: JSON.stringify({ mcpServers: { memgate: { command: 'npx', args: ['-y', 'memgate-cli'] } } }, null, 2),
        },
    remote: {
      lang: 'mcp.json (remote)',
      code: JSON.stringify({ mcpServers: { memgate: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    },
  };
}

export function ConnectGuide({ url, token, compact, filled, onCopied, initial }: { url: string; token: string; compact?: boolean; filled?: boolean; onCopied?: () => void; initial?: ClientKey }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ClientKey | 'remote'>(initial ?? (compact ? 'claude-code' : 'claude-ai'));
  const s = snippets(url, token);
  const options: { value: ClientKey | 'remote'; label: string }[] = [
    ...(compact
      ? []
      : ([
          { value: 'claude-ai', label: 'Claude.ai' },
          { value: 'chatgpt', label: 'ChatGPT' },
        ] as const)),
    { value: 'claude-code', label: 'Claude Code' },
    { value: 'cursor', label: 'Cursor' },
    { value: 'codex', label: 'Codex' },
    { value: 'cli', label: 'CLI · stdio' },
    ...(compact ? ([{ value: 'remote', label: 'Remote MCP' }] as const) : []),
  ];
  let body: ReactNode;
  if (tab === 'claude-ai' || tab === 'chatgpt') {
    const steps = tab === 'claude-ai' ? ['Settings', 'Connectors', 'Add custom connector'] : ['Settings', 'Apps & Connectors', 'Advanced', 'Developer mode', 'Create'];
    body = (
      <div className="space-y-3">
        <p className="text-[14px] leading-[1.7] text-ink-2">{t.connect.oauthHint}</p>
        <UrlRow url={url} />
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-[13px] text-muted">
          <span>{t.connect.path}</span>
          {steps.map((st, i) => (
            <span key={st} className="inline-flex items-center gap-1.5">
              {i > 0 && <Icon name="chevronRight" size={14} className="text-faint" />}
              <span className="kbd-code text-[12px] text-ink-2">{st}</span>
            </span>
          ))}
        </p>
      </div>
    );
  } else {
    const snip = s[tab];
    body = (
      <div className="space-y-3">
        <p className="text-[14px] leading-[1.7] text-ink-2">{filled ? t.connect.filledHint : tab === 'cli' ? t.connect.cliHint : t.connect.tokenHint}</p>
        <CodeBlock code={snip.code} lang={snip.lang} wrap={filled} onCopied={onCopied} />
      </div>
    );
  }
  return (
    <div>
      <Segmented value={tab} onChange={setTab} options={options} className="mb-4" label={t.connect.clientLabel} />
      {body}
    </div>
  );
}

/** The one-command path for local tools: `npx -y memgate-cli setup`. */
export const CLI_SETUP_COMMAND = 'npx -y memgate-cli setup';

export function CliSetup({ className, withTitle = true }: { className?: string; withTitle?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={className} data-testid="cli-setup">
      {withTitle && <h3 className="mb-2 text-[15px] font-semibold">{t.connect.cliTitle}</h3>}
      <div className="flex min-h-11 items-center gap-2 rounded-md border border-line-strong bg-surface py-1.5 pr-1.5 pl-3">
        <span className="font-mono text-[13px] text-faint select-none" aria-hidden="true">
          $
        </span>
        <code className="min-w-0 flex-1 font-mono text-[14px] break-all text-ink">{CLI_SETUP_COMMAND}</code>
        <CopyButton text={CLI_SETUP_COMMAND} />
      </div>
      <p className="mt-2 text-[13px] leading-[1.65] text-ink-2">{t.connect.cliHint2}</p>
      <p className="mt-1 text-[12px] leading-[1.6] text-muted">{t.connect.cliSsh}</p>
    </div>
  );
}

/** A copyable URL; wraps instead of truncating on narrow screens. */
export function UrlRow({ url }: { url: string }) {
  return (
    <div className="flex min-h-10 items-center gap-2 rounded-md border border-line bg-sunken py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 flex-1 font-mono text-[13px] break-all sm:truncate sm:break-normal">{url}</code>
      <CopyButton text={url} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Copy-to-AI prompt: the one thing a user pastes into any AI to get it connected and following
// the memory rules. `token` is the real token (token-created dialog) or omitted (placeholder).

export function AgentPrompt({ origin, token, onCopied, initial = 'agent', className }: { origin: string; token?: string; onCopied?: () => void; initial?: PromptKind; className?: string }) {
  const { t, lang } = useI18n();
  const [kind, setKind] = useState<PromptKind>(initial);
  const { copied, copy } = useCopy();
  const text = buildAgentPrompt({ origin, token, lang, kind });
  const short = buildShortPrompt({ origin, token, lang });
  const real = isRealToken(token);
  return (
    <div className={cx('rounded-lg border border-line-strong bg-surface', className)} data-testid="agent-prompt">
      <div className="flex flex-col gap-3 px-4 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-[15px] font-semibold">{t.prompt.title}</h3>
        <Segmented
          value={kind}
          onChange={setKind}
          label={t.prompt.kindLabel}
          options={[
            { value: 'agent', label: t.prompt.kindAgent },
            { value: 'chat', label: t.prompt.kindChat },
          ]}
        />
      </div>
      <p className="px-4 pt-2 text-[13px] leading-[1.65] text-ink-2">{kind === 'agent' ? t.prompt.agentHint : t.prompt.chatHint}</p>
      <div className="mx-4 mt-3 rounded-md border border-line bg-sunken">
        <pre
          className="max-h-[188px] overflow-y-auto px-3 py-2.5 font-sans text-[13px] leading-[1.7] break-words whitespace-pre-wrap text-ink"
          aria-label={t.prompt.preview}
          tabIndex={0}
          data-testid="agent-prompt-text"
        >
          {text}
        </pre>
      </div>
      <div className="flex flex-col gap-3 px-4 pt-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            copy(text);
            onCopied?.();
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} />
          <span aria-live="polite">{copied ? t.prompt.copied : t.prompt.copy}</span>
        </button>
        {kind === 'agent' ? <ShortPromptButton text={short} onCopied={onCopied} /> : null}
      </div>
      {!real && kind === 'agent' && <p className="border-t border-line px-4 py-2.5 text-[12px] leading-[1.6] text-muted">{t.prompt.placeholder}</p>}
    </div>
  );
}

function ShortPromptButton({ text, onCopied }: { text: string; onCopied?: () => void }) {
  const { t } = useI18n();
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost -mx-3 self-start sm:mx-0 sm:self-auto"
      title={text}
      onClick={() => {
        copy(text);
        onCopied?.();
      }}
    >
      <Icon name={copied ? 'check' : 'link'} size={14} className={copied ? 'text-ok' : 'text-muted'} />
      <span aria-live="polite">{copied ? t.prompt.copied : t.prompt.short}</span>
    </button>
  );
}
