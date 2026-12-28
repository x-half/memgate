import {
  Archive,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Globe,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Menu,
  Pencil,
  Plus,
  Search,
  Server,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { SVGProps } from 'react';

/** One icon set (Lucide), one stroke width, sizes 14/16/18 only. */
const icons = {
  archive: Archive,
  arrowRight: ArrowRight,
  book: BookOpen,
  check: Check,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  clock: Clock,
  copy: Copy,
  download: Download,
  more: Ellipsis,
  external: ExternalLink,
  globe: Globe,
  key: KeyRound,
  link: Link2,
  lock: Lock,
  logout: LogOut,
  menu: Menu,
  pen: Pencil,
  plus: Plus,
  search: Search,
  server: Server,
  terminal: SquareTerminal,
  trash: Trash2,
  alert: TriangleAlert,
  x: X,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof icons;

export function Icon({ name, size = 16, strokeWidth = 1.75, ...rest }: { name: IconName; size?: 14 | 16 | 18; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  const C = icons[name];
  return <C size={size} strokeWidth={strokeWidth} aria-hidden="true" {...(rest as object)} />;
}

export function GitHubMark({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49l-.01-1.7c-2.78.62-3.37-1.36-3.37-1.36-.46-1.18-1.11-1.5-1.11-1.5-.91-.63.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.85.09-.67.35-1.12.64-1.38-2.22-.26-4.55-1.14-4.55-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.7 0 0 .84-.28 2.75 1.05A9.36 9.36 0 0 1 12 6.84c.85 0 1.7.12 2.5.34 1.9-1.33 2.74-1.05 2.74-1.05.55 1.4.2 2.44.1 2.7.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.8-4.57 5.05.36.32.68.94.68 1.9l-.01 2.81c0 .27.18.6.69.49A10.24 10.24 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

/** Brand mark: a vermilion seal with a white gateway. Shared with the worker (consent page) and favicon.svg. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <rect width="32" height="32" rx="6" fill="#C23B1E" />
      <path d="M9.5 24V14.5a6.5 6.5 0 0 1 13 0V24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="square" />
      <path d="M13.75 24v-8.75a2.25 2.25 0 0 1 4.5 0V24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="square" opacity=".6" />
    </svg>
  );
}

/** Mark + wordmark, used in every header. */
export function Brand({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
      <Logo size={22} />
      <span className={compact ? 'max-sm:sr-only' : undefined}>MemGate</span>
    </span>
  );
}
