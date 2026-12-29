import { createContext, useCallback, useContext, useEffect, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Minimal router (history API)

const listeners = new Set<() => void>();
export function navigate(to: string, replace = false) {
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  listeners.forEach((l) => l());
  if (!to.includes('#')) window.scrollTo({ top: 0 });
}

export function useLocation() {
  const [loc, setLoc] = useState(() => ({ path: location.pathname, search: location.search }));
  useEffect(() => {
    const update = () => setLoc({ path: location.pathname, search: location.search });
    listeners.add(update);
    window.addEventListener('popstate', update);
    return () => {
      listeners.delete(update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  return loc;
}

export function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    rest.onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/auth/') || href.startsWith('/api/')) return;
    e.preventDefault();
    navigate(href);
  };
  return (
    <a href={href} {...rest} onClick={onClick}>
      {children}
    </a>
  );
}

// ---------------------------------------------------------------------------
// API client

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let csrfToken = '';
export const getCsrf = () => csrfToken;
export const setCsrf = (t: string) => {
  csrfToken = t;
};

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set('Content-Type', 'application/json');
  if (init.method && init.method !== 'GET') headers.set('X-CSRF-Token', csrfToken);
  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new ApiError(res.status, body.message ?? body.error ?? res.statusText);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Types

export interface Config {
  version: string;
  publicUrl: string;
  mcpUrl: string;
  repoUrl: string;
  github: boolean;
  devLogin: boolean;
  /** App-review sign-in (email + password) is configured on this deployment. */
  reviewLogin?: boolean;
}
export interface User {
  id: string;
  login: string | null;
  name: string | null;
  avatarUrl: string | null;
}
export interface Stats {
  active: number;
  archived: number;
  topics: number;
}
export interface Memory {
  id: string;
  topic: string;
  title: string;
  content: string;
  tags: string[];
  source_agent: string;
  status: 'active' | 'archived';
  archived_reason: string | null;
  created_at: number;
  updated_at: number;
}
export interface TokenInfo {
  id: string;
  kind: 'bearer' | 'oauth';
  name: string;
  prefix: string;
  lastClient: string | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
  /** AIs that used this credential, most recent first. */
  clients?: { name: string; at: number }[];
}
export interface AuditEvent {
  id: string;
  action: string;
  clientName: string;
  memoryId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// App state: config + session

interface AppState {
  config: Config | null;
  user: User | null;
  stats: Stats | null;
  loading: boolean;
  refresh: () => Promise<void>;
}
const AppCtx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const me = await api<{ user: User | null; csrfToken: string | null; stats: Stats | null }>('/session');
      setCsrf(me.csrfToken ?? '');
      setUser(me.user);
      setStats(me.stats);
    } catch {
      setUser(null);
      setStats(null);
    }
  }, []);
  useEffect(() => {
    Promise.all([api<Config>('/config').then(setConfig).catch(() => setConfig(null)), refresh()]).finally(() => setLoading(false));
  }, [refresh]);
  return <AppCtx.Provider value={{ config, user, stats, loading, refresh }}>{children}</AppCtx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

export const mcpUrl = (c: Config | null) => c?.mcpUrl ?? `${location.origin}/mcp`;

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

/** Whether this deployment can sign anyone in (null while the config is loading). */
export const signInOpen = (c: Config | null): boolean | null => (c === null ? null : c.github || c.devLogin);
export const repoUrl = (c: Config | null) => c?.repoUrl ?? 'https://github.com/x-half/memgate';
export const selfHostUrl = (c: Config | null) => `${repoUrl(c)}#self-hosting`;

/** Memories written before writes required an identity carry "unknown (token …)" as their source. */
export const isUnknownSource = (name: string | null | undefined) => !name || /^unknown(\s*\(|$)/i.test(name.trim());
