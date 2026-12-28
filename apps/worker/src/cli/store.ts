/**
 * Storage for memgate-cli sign-ins (table cli_auth, migration 0004). Every secret is stored as
 * its SHA-256; redeeming deletes the record in the same statement, so codes are single use.
 */
import { newId, randomBase62, sha256Hex } from '../lib/crypto';
import { LIMITS } from '../lib/limits';

export interface CliAuthRow {
  id: string;
  kind: 'loopback' | 'device';
  secret_hash: string;
  user_code_hash: string | null;
  code_challenge: string | null;
  device_name: string;
  client_name: string;
  user_id: string | null;
  status: 'pending' | 'approved' | 'denied';
  last_poll_at: number | null;
  created_at: number;
  expires_at: number;
}

/** RFC 8628 §6.1: consonants only (no vowels → no words, no 0/O 1/I confusion). 20^8 ≈ 2.6e10. */
export const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';

export function newUserCode(): string {
  let out = '';
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 240) out += USER_CODE_ALPHABET[b % 20]; // 240 = 20*12, no modulo bias
      if (out.length === 8) break;
    }
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** Accepts "bcdf-ghjk", "BCDF GHJK", "BCDFGHJK"; returns the canonical XXXX-XXXX or null. */
export function normalizeUserCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.toUpperCase().replace(/[\s\-_.]/g, '');
  if (s.length !== 8 || [...s].some((ch) => !USER_CODE_ALPHABET.includes(ch))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** base64url(SHA-256(verifier)) as in RFC 7636 S256. */
export async function pkceS256(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  let bin = '';
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
export const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
export const STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Device / host name the CLI reports: printable, no angle brackets, ≤ 64 code points. */
export function cleanDeviceName(v: unknown): string {
  if (typeof v !== 'string') return 'unknown device';
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001F\u007F-\u009F<>"'`\\]/g, '').replace(/\s+/g, ' ').trim();
  return s ? [...s].slice(0, 64).join('') : 'unknown device';
}

/** Requesting client, e.g. "memgate-cli 0.2.0". Anything unexpected falls back to memgate-cli. */
export function cleanCliClient(v: unknown): string {
  if (typeof v !== 'string') return 'memgate-cli';
  const s = v.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 ._()/+-]{0,47}$/.test(s) ? s : 'memgate-cli';
}

export class CliAuthRepo {
  constructor(private db: D1Database) {}

  /** Loopback: the user approved on /cli/authorize. Returns the one-time code for the redirect. */
  async createLoopbackCode(p: { userId: string; challenge: string; device: string; client: string }, now = Date.now()): Promise<string> {
    const code = randomBase62(43);
    await this.db
      .prepare(
        `INSERT INTO cli_auth (id, kind, secret_hash, code_challenge, device_name, client_name, user_id, status, created_at, expires_at)
         VALUES (?, 'loopback', ?, ?, ?, ?, ?, 'approved', ?, ?)`,
      )
      .bind(newId('cli'), await sha256Hex(code), p.challenge, p.device, p.client, p.userId, now, now + LIMITS.cliCodeTtlMs)
      .run();
    return code;
  }

  /** Single use: the record is gone after this call whatever the outcome. */
  async takeLoopbackCode(code: string): Promise<CliAuthRow | null> {
    if (!/^[0-9A-Za-z]{43}$/.test(code)) return null;
    return this.db
      .prepare(`DELETE FROM cli_auth WHERE secret_hash = ? AND kind = 'loopback' RETURNING *`)
      .bind(await sha256Hex(code))
      .first<CliAuthRow>();
  }

  async createDeviceCode(p: { device: string; client: string }, now = Date.now()): Promise<{ deviceCode: string; userCode: string; expiresAt: number }> {
    const deviceCode = randomBase62(43);
    const expiresAt = now + LIMITS.deviceCodeTtlMs;
    for (let attempt = 0; ; attempt++) {
      const userCode = newUserCode();
      try {
        await this.db
          .prepare(
            `INSERT INTO cli_auth (id, kind, secret_hash, user_code_hash, device_name, client_name, status, created_at, expires_at)
             VALUES (?, 'device', ?, ?, ?, ?, 'pending', ?, ?)`,
          )
          .bind(newId('cli'), await sha256Hex(deviceCode), await sha256Hex(userCode), p.device, p.client, now, expiresAt)
          .run();
        return { deviceCode, userCode, expiresAt };
      } catch (e) {
        // A live user code collided (UNIQUE): draw again.
        if (attempt >= 3 || !/UNIQUE/i.test(String(e))) throw e;
      }
    }
  }

  async findPendingByUserCode(userCode: string, now = Date.now()): Promise<CliAuthRow | null> {
    return this.db
      .prepare(`SELECT * FROM cli_auth WHERE user_code_hash = ? AND kind = 'device' AND status = 'pending' AND expires_at > ?`)
      .bind(await sha256Hex(userCode), now)
      .first<CliAuthRow>();
  }

  /** Approve or deny a pending device record. Returns false when it is no longer pending. */
  async decideDevice(userCode: string, userId: string, approve: boolean, now = Date.now()): Promise<boolean> {
    const r = await this.db
      .prepare(`UPDATE cli_auth SET status = ?, user_id = ? WHERE user_code_hash = ? AND kind = 'device' AND status = 'pending' AND expires_at > ?`)
      .bind(approve ? 'approved' : 'denied', userId, await sha256Hex(userCode), now)
      .run();
    return (r.meta.changes ?? 0) > 0;
  }

  async getDevice(deviceCode: string): Promise<CliAuthRow | null> {
    if (!/^[0-9A-Za-z]{43}$/.test(deviceCode)) return null;
    return this.db.prepare(`SELECT * FROM cli_auth WHERE secret_hash = ? AND kind = 'device'`).bind(await sha256Hex(deviceCode)).first<CliAuthRow>();
  }

  /** Records a poll; returns the previous poll time. */
  async touchPoll(id: string, now = Date.now()): Promise<void> {
    await this.db.prepare(`UPDATE cli_auth SET last_poll_at = ? WHERE id = ?`).bind(now, id).run();
  }

  /** Atomically redeems an approved device record (single use). */
  async takeApprovedDevice(id: string): Promise<CliAuthRow | null> {
    return this.db.prepare(`DELETE FROM cli_auth WHERE id = ? AND kind = 'device' AND status = 'approved' RETURNING *`).bind(id).first<CliAuthRow>();
  }

  async delete(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM cli_auth WHERE id = ?`).bind(id).run();
  }
}
