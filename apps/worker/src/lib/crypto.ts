const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Unbiased base62 string from CSPRNG bytes (rejection sampling). */
export function randomBase62(length: number): string {
  let out = '';
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const b of bytes) {
      if (b < 248) out += BASE62[b % 62]; // 248 = 62*4, avoids modulo bias
      if (out.length === length) break;
    }
  }
  return out;
}

/** Random id with a short type prefix, e.g. mem_3fK9..., 22 base62 chars (~131 bits). */
export function newId(prefix: string): string {
  return `${prefix}_${randomBase62(22)}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison (length leak only). */
export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i]! ^ eb[i]!;
  return diff === 0;
}

export const TOKEN_PREFIX = 'mg_sk_';
/** mg_sk_ + 43 base62 chars ≈ 256 bits of entropy. */
export const TOKEN_RANDOM_LEN = 43;
export const TOKEN_RE = /^mg_sk_[0-9A-Za-z]{43}$/;

export function generateAgentToken(): { token: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBase62(TOKEN_RANDOM_LEN);
  // Shown in the console to tell tokens apart: "mg_sk_AbCd" (first 10 chars), never enough to use.
  return { token, prefix: token.slice(0, 10) };
}

export function hashToken(token: string): Promise<string> {
  return sha256Hex(token);
}
