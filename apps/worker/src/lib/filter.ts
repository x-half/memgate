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
/**
 * NFKC folds full-width digits/letters/spaces (４１１１ → 4111, U+3000 → space); invisible
 * format characters (zero-width space/joiners, word joiner, BOM, soft hyphen) are removed so
 * they cannot be used to split a secret.
 */
export function normalizeForScan(text: string): string {
  return text.normalize('NFKC').replace(/[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
}

export function scanSensitive(...texts: (string | undefined | null)[]): SensitiveHit[] {
  const joined = normalizeForScan(texts.filter((t): t is string => typeof t === 'string' && t.length > 0).join('\n'));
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

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** "managed-by-bitwarden", "see vault", "stored_in_env": lowercase words joined by - _ or space. */
const WORD_PHRASE = /^[a-z]+(?:[-_ ][a-z]+)+$/;

function charClasses(v: string): number {
  return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
}

/** After an explicit separator (":" "=" "："): anything that is not a placeholder, a description or a word phrase. */
function valueAfterStrongSeparator(v: string): boolean {
  if (v.length < 4 || PLACEHOLDER.test(v) || CJK.test(v) || WORD_PHRASE.test(v)) return false;
  return true;
}

/**
 * After a weak separator ("is", "是", "为" or just a space): only values that look like a
 * secret: no CJK, at least 6 characters, at least two character classes, not a word phrase.
 * "密码是用户自己设置的" and "口令为本周例会" are descriptions, "password is Hunter2Secret" is not.
 */
function valueLooksSecret(v: string): boolean {
  if (v.length < 6 || PLACEHOLDER.test(v) || CJK.test(v) || WORD_PHRASE.test(v) || /[/\\]|^~/.test(v)) return false;
  const letter = /[A-Za-z]/.test(v);
  const digit = /[0-9]/.test(v);
  return (letter && digit) || (/[a-z]/.test(v) && /[A-Z]/.test(v) && v.length >= 8) || charClasses(v) >= 3;
}

const EN_KEY =
  '(?<![A-Za-z])(?:password|passwd|passphrase|pwd|client[_-]?secret|api[_-]?key|access[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|private[_-]?key)(?![A-Za-z])';
const CN_KEY = '(?:支付密码|登录密码|密码|口令|密钥|私钥)';
const VALUE = '["\'“]?([^\\s"\'”,;，；。、]{4,})';

/**
 * key: value pairs where the key names a secret. Strong separators flag any real value; weak
 * ones ("password is X", "密码 X", "密码是X") only flag values that look like a secret, so
 * "password manager: 1Password" or "密码管理器：Bitwarden" (key not directly followed by a
 * separator) and descriptive Chinese text are not flagged.
 */
function hasPasswordField(text: string): boolean {
  const strong = new RegExp(`(?:${EN_KEY}|${CN_KEY})\\s*["']?\\s*[:=：]\\s*${VALUE}`, 'giu');
  const weak = new RegExp(`(?:${EN_KEY}(?:\\s+(?:is|was)\\s*[:=]?|\\s+)|${CN_KEY}\\s*(?:是|为|為|\\s)\\s*)${VALUE}`, 'giu');
  const clean = (v: string) => v.replace(/[.。!！?？)）:：=]+$/, '');
  for (const m of text.matchAll(strong)) if (valueAfterStrongSeparator(clean(m[1] ?? ''))) return true;
  for (const m of text.matchAll(weak)) if (valueLooksSecret(clean(m[1] ?? ''))) return true;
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

/**
 * Issuer prefixes that are distinctive enough to match without context: Visa (4), Mastercard
 * (51–55, 2221–2720), Amex (34/37).
 */
function issuerWithoutContext(d: string): boolean {
  const n2 = Number(d.slice(0, 2));
  const n4 = Number(d.slice(0, 4));
  if (d[0] === '4') return d.length === 13 || d.length === 16 || d.length === 19;
  if (n2 >= 51 && n2 <= 55) return d.length === 16;
  if (n4 >= 2221 && n4 <= 2720) return d.length === 16;
  if (n2 === 34 || n2 === 37) return d.length === 15;
  return false;
}

/**
 * Prefixes shared with many ordinary ids (UnionPay 62/81, Discover 6011/644–65, JCB 35,
 * Diners 30/36/38/39, Maestro 50/56–69). About 10% of random 16–19 digit numbers pass Luhn,
 * so these count only next to a card word (卡号, 银行卡, card, visa, …).
 */
function issuerWithContext(d: string): boolean {
  const n2 = Number(d.slice(0, 2));
  const n4 = Number(d.slice(0, 4));
  if (d.startsWith('6011') || d.startsWith('65') || (n4 >= 6440 && n4 <= 6499)) return d.length >= 16;
  if (n4 >= 3528 && n4 <= 3589) return d.length >= 16;
  if (n2 === 36 || n2 === 38 || n2 === 39 || (n4 >= 3000 && n4 <= 3059)) return d.length >= 14;
  if (n2 === 62 || n2 === 81) return d.length >= 16;
  if (n2 === 50 || (n2 >= 56 && n2 <= 69)) return d.length >= 12;
  return false;
}

const CARD_CONTEXT = /卡号|银行卡|信用卡|借记卡|储蓄卡|银联|卡片|\bcard\b|visa|master ?card|amex|american express|unionpay|union pay|\bjcb\b|discover|diners|maestro|\bcvv\b|\bcvc\b|有效期|expir/i;

/**
 * Card numbers: 13–19 digits, contiguous or in groups split by single spaces, dashes or dots,
 * not glued to other digits/letters, with a known issuer prefix and a valid Luhn checksum.
 */
function hasCardNumber(text: string): boolean {
  const pattern = /(?<![0-9A-Za-z.])(?:\d[ .-]?){12,18}\d(?![0-9A-Za-z]|\.\d)/g;
  for (const m of text.matchAll(pattern)) {
    const raw = m[0];
    // Separators every 1-2 digits or mixed separators look like phone numbers / dates, not cards.
    const seps = new Set(raw.match(/[ .-]/g) ?? []);
    if (seps.size > 1) continue;
    const groups = raw.split(/[ .-]/);
    if (groups.length > 1 && groups.some((g) => g.length < 3)) continue;
    const digits = raw.replace(/[ .-]/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    if (/^(\d)\1+$/.test(digits)) continue;
    if (!luhnValid(digits)) continue;
    if (issuerWithoutContext(digits)) return true;
    if (issuerWithContext(digits)) {
      const at = m.index ?? 0;
      const around = text.slice(Math.max(0, at - 24), at) + ' ' + text.slice(at + raw.length, at + raw.length + 24);
      if (CARD_CONTEXT.test(around)) return true;
    }
  }
  return false;
}

const CN_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CN_CHECK = '10X98765432';

/** GB 11643-1999 18-digit resident ID: region + valid birth date + sequence + mod 11-2 checksum. */
function hasCnIdNumber(text: string): boolean {
  // Contiguous, or written 6 + 8 + 4 with single spaces or dashes ("110101 19900307 7766").
  const pattern = /(?<![0-9A-Za-z])([1-9]\d{5})[ -]?((?:18|19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[ -]?(\d{3})([0-9Xx])(?![0-9A-Za-z])/g;
  for (const m of text.matchAll(pattern)) {
    const id = m[0].replace(/[ -]/g, '').toUpperCase();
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
