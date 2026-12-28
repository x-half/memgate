/**
 * Sensitive-data filter. Memories are stored in plaintext, so anything that looks like a
 * credential or a personal identifier is rejected before it reaches the database.
 * Rules aim for high precision: checksums (Luhn, GB 11643) and known prefixes keep
 * ordinary ids, timestamps and order numbers from being flagged.
 */

export interface SensitiveHit {
  kind: string;
  label: string;
}

interface Rule {
  kind: string;
  label: string;
  test: (text: string) => boolean;
}

const re = (pattern: RegExp) => (text: string) => {
  pattern.lastIndex = 0;
  return pattern.test(text);
};

// Boundary helpers: tokens must not be glued to other token characters.
const B = '(?<![A-Za-z0-9_-])';

const RULES: Rule[] = [
  { kind: 'private_key', label: 'private key block', test: re(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/) },
  { kind: 'memgate_token', label: 'MemGate agent token (mg_sk_)', test: re(new RegExp(`${B}mg_sk_[0-9A-Za-z]{20,}`)) },
  { kind: 'openai_key', label: 'API key (sk-…)', test: re(new RegExp(`${B}sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}`)) },
  { kind: 'stripe_key', label: 'Stripe key', test: re(new RegExp(`${B}(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{16,}`)) },
  { kind: 'github_token', label: 'GitHub token', test: re(new RegExp(`${B}(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})`)) },
  { kind: 'slack_token', label: 'Slack token', test: re(new RegExp(`${B}xox[abposre]-[A-Za-z0-9-]{10,}`)) },
  { kind: 'aws_key', label: 'AWS access key id', test: re(/(?<![A-Z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{16}(?![A-Z0-9])/) },
  { kind: 'google_key', label: 'Google API key', test: re(new RegExp(`${B}AIza[0-9A-Za-z_-]{35}`)) },
  { kind: 'huggingface_token', label: 'Hugging Face token', test: re(new RegExp(`${B}hf_[A-Za-z0-9]{30,}`)) },
  { kind: 'jwt', label: 'JWT / bearer token', test: re(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/) },
  {
    kind: 'bearer_header',
    label: 'Authorization header value',
    test: re(/\b(?:authorization|bearer)\s*[:=]?\s*bearer\s+[A-Za-z0-9._~+/=-]{16,}/i),
  },
  { kind: 'password_field', label: 'password / secret value', test: hasPasswordField },
  { kind: 'credit_card', label: 'payment card number', test: hasCardNumber },
  { kind: 'cn_id', label: 'Chinese resident ID number', test: hasCnIdNumber },
];

/** Returns every rule that matched; empty array means the text is clean. */
export function scanSensitive(...texts: (string | undefined | null)[]): SensitiveHit[] {
  const joined = texts.filter((t): t is string => typeof t === 'string' && t.length > 0).join('\n');
  if (!joined) return [];
  return RULES.filter((r) => r.test(joined)).map(({ kind, label }) => ({ kind, label }));
}

export function sensitiveMessage(hits: SensitiveHit[]): string {
  const what = hits.map((h) => h.label).join(', ');
  return (
    `Rejected: the memory appears to contain sensitive data (${what}). ` +
    'MemGate stores memories in plaintext and never accepts credentials or personal identifiers. ' +
    'Remove or redact the value (e.g. replace it with [REDACTED] or describe it without the secret, ' +
    'such as "API key is kept in 1Password") and call memory_upsert again.'
  );
}

// ---------------------------------------------------------------------------

const PLACEHOLDER = /^(?:\[?redacted\]?|<redacted>|\*+|x{3,}|\.{3,}|…|<[^>]*>|\{[^}]*\}|\$\{?[A-Z_]+\}?|null|none|n\/a|tbd|todo|changeme)$/i;

/**
 * key: value pairs where the key names a secret. Requires a separator directly after the key
 * so phrases like "密码管理器: 1Password" or "password manager: Bitwarden" are not flagged.
 */
function hasPasswordField(text: string): boolean {
  const pattern =
    /(?<![A-Za-z])(?:password|passwd|passphrase|pwd|client[_-]?secret|api[_-]?key|access[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|private[_-]?key)(?![A-Za-z])\s*["']?\s*[:=：]\s*["']?([^\s"',;，；]{4,})|(?:密码|口令|密钥|私钥|支付密码|登录密码)\s*(?:是|为|[:=：])\s*["'“]?([^\s"'”,;，；。]{4,})/gi;
  for (const m of text.matchAll(pattern)) {
    const value = (m[1] ?? m[2] ?? '').replace(/[.。]+$/, '');
    if (value.length >= 4 && !PLACEHOLDER.test(value)) return true;
  }
  return false;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Known issuer prefixes (Visa, Mastercard, Amex, Discover, JCB, Diners, UnionPay, Maestro). */
function plausibleIssuer(d: string): boolean {
  const n2 = Number(d.slice(0, 2));
  const n4 = Number(d.slice(0, 4));
  if (d[0] === '4') return d.length === 13 || d.length === 16 || d.length === 19;
  if (n2 >= 51 && n2 <= 55) return d.length === 16;
  if (n4 >= 2221 && n4 <= 2720) return d.length === 16;
  if (n2 === 34 || n2 === 37) return d.length === 15;
  if (d.startsWith('6011') || d.startsWith('65') || (n4 >= 6440 && n4 <= 6499)) return d.length >= 16;
  if (n4 >= 3528 && n4 <= 3589) return d.length >= 16;
  if (n2 === 36 || n2 === 38 || n2 === 39 || (n4 >= 3000 && n4 <= 3059)) return d.length >= 14;
  if (n2 === 62 || n2 === 81) return d.length >= 16;
  if (n2 === 50 || (n2 >= 56 && n2 <= 69)) return d.length >= 12;
  return false;
}

/**
 * Card numbers: 13–19 digits, contiguous or in groups split by single spaces/dashes,
 * not glued to other digits/letters, with a plausible issuer prefix and a valid Luhn checksum.
 */
function hasCardNumber(text: string): boolean {
  const pattern = /(?<![0-9A-Za-z])(?:\d[ -]?){12,18}\d(?![0-9A-Za-z])/g;
  for (const m of text.matchAll(pattern)) {
    const raw = m[0];
    // Mixed separators or separators every 1-2 digits look like phone numbers / dates, not cards.
    const groups = raw.split(/[ -]/);
    if (groups.length > 1 && groups.some((g) => g.length < 3)) continue;
    const digits = raw.replace(/[ -]/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    if (/^(\d)\1+$/.test(digits)) continue;
    if (plausibleIssuer(digits) && luhnValid(digits)) return true;
  }
  return false;
}

const CN_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CN_CHECK = '10X98765432';

/** GB 11643-1999 18-digit resident ID: region + valid birth date + sequence + mod 11-2 checksum. */
function hasCnIdNumber(text: string): boolean {
  const pattern = /(?<![0-9A-Za-z])([1-9]\d{5})((?:18|19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d{3})([0-9Xx])(?![0-9A-Za-z])/g;
  for (const m of text.matchAll(pattern)) {
    const id = m[0].toUpperCase();
    const y = Number(m[2]);
    const mo = Number(m[3]);
    const d = Number(m[4]);
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) continue;
    let sum = 0;
    for (let i = 0; i < 17; i++) sum += (id.charCodeAt(i) - 48) * CN_WEIGHTS[i]!;
    if (CN_CHECK[sum % 11] === id[17]) return true;
  }
  return false;
}
