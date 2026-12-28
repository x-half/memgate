import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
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
      <div className="animate-fade-in absolute inset-0 bg-black/25 backdrop-blur-[3px]" onClick={() => dismissible && onClose()} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="animate-scale-in relative max-h-[92vh] w-full overflow-y-auto rounded-t-[24px] border border-hairline bg-white p-6 outline-none sm:rounded-[24px] sm:p-8"
        style={{ maxWidth: width, boxShadow: 'var(--shadow-lift)' }}
      >
        <div className="mx-auto -mt-2 mb-4 h-[5px] w-9 rounded-full bg-black/15 sm:hidden" aria-hidden="true" />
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
      <div className={cx('mb-4 flex h-11 w-11 items-center justify-center rounded-full', props.danger ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent')}>
        <Icon name={props.danger ? 'alert' : 'check'} size={22} />
      </div>
      <h2 id="confirm-title" className="font-display text-[21px] font-semibold tracking-tight">
        {props.title}
      </h2>
      <div className="mt-2 text-[15px] leading-relaxed text-muted">{props.body}</div>
      {props.children}
      <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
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
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors',
        copied ? 'bg-ok/10 text-ok' : 'bg-black/[0.04] text-ink-2 hover:bg-black/[0.07]',
        className,
      )}
      aria-label={label === false ? (copied ? t.tokens.copied : t.tokens.copy) : undefined}
    >
      <Icon name={copied ? 'check' : 'copy'} size={15} />
      <span aria-live="polite" className={cx(label === false && 'sr-only')}>
        {copied ? t.tokens.copied : t.tokens.copy}
      </span>
    </button>
  );
}

/** Code snippet. `wrap` breaks long lines (token snippets must be fully visible) and caps the height. */
export function CodeBlock({ code, lang, wrap, onCopied }: { code: string; lang?: string; wrap?: boolean; onCopied?: () => void }) {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-hairline bg-[#fafafc]">
      <div className="flex items-center justify-between border-b border-hairline px-4 py-2">
        <span className="font-mono text-[12px] text-muted">{lang ?? ''}</span>
        <CopyButton text={code} onCopied={onCopied} />
      </div>
      <pre
        className={cx(
          'px-4 py-3.5 font-mono text-[12.5px] leading-[1.7] text-ink',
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
      <div ref={ref} className={cx('no-scrollbar inline-flex max-w-full overflow-x-auto rounded-full bg-black/[0.045] p-1', fade && 'fade-x')} role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={cx(
              'h-8 shrink-0 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap transition-all duration-200',
              o.value === value ? 'bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.1)]' : 'text-muted hover:text-ink',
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
    <div className={cx('inline-flex h-8 items-center rounded-full bg-black/[0.045] p-0.5 text-[13px] font-medium', className)} role="group" aria-label={t.common.lang}>
      {(['zh', 'en'] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          lang={l === 'zh' ? 'zh-CN' : 'en'}
          className={cx('h-7 min-w-[36px] rounded-full px-2 transition-all', lang === l ? 'bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.1)]' : 'text-muted hover:text-ink')}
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
        <div key={msg.id} className="animate-fade-up pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4" role="status" aria-live="polite">
          <div className="flex items-center gap-2 rounded-full border border-hairline bg-white/90 px-4 py-2.5 text-[14px] text-ink backdrop-blur" style={{ boxShadow: 'var(--shadow-lift)' }}>
            <Icon name="check" size={16} className="text-ok" />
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
      code: `[mcp_servers.memgate]\ncommand = "npx"\nargs = ["-y", "memgate-cli"]\nenv = { MEMGATE_TOKEN = "${token}", MEMGATE_URL = "${url}" }`,
    },
    cli: {
      lang: 'mcp.json (stdio)',
      code: JSON.stringify({ mcpServers: { memgate: { command: 'npx', args: ['-y', 'memgate-cli'], env: { MEMGATE_TOKEN: token, MEMGATE_URL: url } } } }, null, 2),
    },
    remote: {
      lang: 'mcp.json (remote)',
      code: JSON.stringify({ mcpServers: { memgate: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
    },
  };
}

export function ConnectGuide({ url, token, compact, filled, onCopied }: { url: string; token: string; compact?: boolean; filled?: boolean; onCopied?: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ClientKey | 'remote'>(compact ? 'claude-code' : 'claude-ai');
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
        <p className="text-[14px] leading-relaxed text-muted">{t.connect.oauthHint}</p>
        <UrlRow url={url} />
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 text-[13px] text-muted">
          <span>{t.connect.path}</span>
          {steps.map((st, i) => (
            <span key={st} className="inline-flex items-center gap-1.5">
              {i > 0 && <span aria-hidden="true">→</span>}
              <span className="kbd-code font-sans text-[12.5px] text-ink-2">{st}</span>
            </span>
          ))}
        </p>
      </div>
    );
  } else {
    const snip = s[tab];
    body = (
      <div className="space-y-3">
        <p className="text-[14px] leading-relaxed text-muted">{filled ? t.connect.filledHint : tab === 'cli' ? t.connect.cliHint : t.connect.tokenHint}</p>
        <CodeBlock code={snip.code} lang={snip.lang} wrap={filled} onCopied={onCopied} />
      </div>
    );
  }
  return (
    <div>
      <Segmented value={tab} onChange={setTab} options={options} className="mb-4" />
      {body}
    </div>
  );
}

/** A copyable URL; wraps instead of truncating on narrow screens. */
export function UrlRow({ url }: { url: string }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-[#fafafc] py-2 pr-2 pl-4">
      <code className="min-w-0 flex-1 font-mono text-[13px] break-all sm:truncate sm:break-normal">{url}</code>
      <CopyButton text={url} />
    </div>
  );
}
