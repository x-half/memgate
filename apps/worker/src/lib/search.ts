/**
 * Query planning for the trigram FTS index.
 *
 * The trigram tokenizer only matches terms of >= 3 characters, so a query is split into
 * whitespace-separated terms: long terms become quoted FTS5 phrases (user text can never
 * inject FTS syntax such as NEAR, OR, column filters or `*`), and 1–2 character terms
 * (very common in Chinese, e.g. "咖啡") are matched with an escaped LIKE instead.
 */

export interface SearchPlan {
  /** FTS5 MATCH expression for long terms, AND-combined. Null when there are none. */
  ftsAnd: string | null;
  /** Same terms OR-combined, used as a relaxed second pass. */
  ftsOr: string | null;
  /**
   * Last-resort fuzzy pass: every trigram of long CJK terms, OR-combined, so a natural
   * sentence such as "用户喜欢喝什么咖啡" still finds "喜欢喝咖啡". Ranked by bm25.
   */
  ftsFuzzy: string | null;
  /** CJK bigram LIKE patterns for a final scored pass (natural-language Chinese questions). */
  bigramPatterns: string[];
  /** Escaped LIKE patterns (with ESCAPE '\') for short terms; every one must match. */
  likePatterns: string[];
  terms: string[];
}

const MAX_TERMS = 8;
/** D1 rejects LIKE patterns longer than 50 bytes. */
const LIKE_MAX_BYTES = 50;

const cpLen = (s: string) => [...s].length;

export function quoteFtsTerm(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function planSearch(query: string): SearchPlan {
  // Split on whitespace and on punctuation that cannot be part of a meaningful term.
  const raw = query
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .split(/[\s,，;；、。!！?？()（）[\]【】{}"'“”‘’<>《》|]+/u)
    .map((t) => t.trim())
    .filter(Boolean);
  const terms = [...new Set(raw)].slice(0, MAX_TERMS);

  const long: string[] = [];
  const likePatterns: string[] = [];
  for (const t of terms) {
    if (cpLen(t) >= 3) {
      long.push(quoteFtsTerm(t));
    } else {
      const pattern = `%${escapeLike(t)}%`;
      if (new TextEncoder().encode(pattern).length <= LIKE_MAX_BYTES) likePatterns.push(pattern);
    }
  }
  const grams = new Set<string>();
  const bigrams = new Set<string>();
  for (const t of terms) {
    const cps = [...t];
    if (cps.length > 3 && /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(t)) {
      for (let i = 0; i + 3 <= cps.length && grams.size < 16; i++) grams.add(cps.slice(i, i + 3).join(''));
      for (let i = 0; i + 2 <= cps.length && bigrams.size < 12; i++) {
        const bg = cps.slice(i, i + 2).join('');
        if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2}$/u.test(bg)) bigrams.add(bg);
      }
    }
  }
  return {
    bigramPatterns: [...bigrams].map((b) => `%${escapeLike(b)}%`),
    ftsFuzzy: grams.size ? [...grams].map(quoteFtsTerm).join(' OR ') : null,
    ftsAnd: long.length ? long.join(' AND ') : null,
    ftsOr: long.length > 1 ? long.join(' OR ') : null,
    likePatterns,
    terms,
  };
}

/** A short excerpt of `content` centred on the first matching term. */
export function excerpt(content: string, terms: string[], max = 160): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  if (chars.length <= max) return flat;
  const lower = flat.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  // Convert UTF-16 index to code point index.
  const cpAt = at < 0 ? 0 : [...flat.slice(0, at)].length;
  let start = Math.max(0, cpAt - Math.floor(max / 3));
  if (start + max > chars.length) start = Math.max(0, chars.length - max);
  const body = chars.slice(start, start + max).join('');
  return `${start > 0 ? '…' : ''}${body}${start + max < chars.length ? '…' : ''}`;
}
