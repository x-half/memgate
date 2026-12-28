import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAuth } from '../src/auth';
import { configDir, findCredential, readCredentials, removeCredential, saveCredential, type StoredCredential } from '../src/credentials';

const TOKEN = 'mg_sk_' + 'b'.repeat(43);
const cred = (server: string, token = TOKEN): StoredCredential => ({
  server,
  mcp_url: `${server}/mcp`,
  token,
  token_id: 'tok_1',
  token_name: 'CLI · box',
  account: { login: 'half', name: null },
  created_at: new Date(0).toISOString(),
});
const tmp = () => join(mkdtempSync(join(tmpdir(), 'mg-cred-')), 'nested', 'credentials.json');

describe('credentials file', () => {
  it('is written 0600 inside a 0700 directory, atomically, and read back', () => {
    const p = tmp();
    saveCredential(cred('https://mem.halfxai.com'), p);
    if (process.platform !== 'win32') {
      expect(statSync(p).mode & 0o777).toBe(0o600);
      expect(statSync(join(p, '..')).mode & 0o777).toBe(0o700);
    }
    const f = readCredentials(p);
    expect(f.default).toBe('https://mem.halfxai.com');
    expect(findCredential(f)?.token).toBe(TOKEN);
    expect(readFileSync(p, 'utf8')).not.toContain('.tmp');
  });

  it('keeps one entry per server; the last login becomes the default; logout removes one', () => {
    const p = tmp();
    saveCredential(cred('https://mem.halfxai.com'), p);
    saveCredential(cred('https://self.example.com', 'mg_sk_' + 'c'.repeat(43)), p);
    let f = readCredentials(p);
    expect(Object.keys(f.servers)).toHaveLength(2);
    expect(findCredential(f)?.server).toBe('https://self.example.com');
    expect(findCredential(f, 'https://mem.halfxai.com')?.token).toBe(TOKEN);
    expect(removeCredential('https://self.example.com', p)?.server).toBe('https://self.example.com');
    f = readCredentials(p);
    expect(f.default).toBe('https://mem.halfxai.com');
    removeCredential('https://mem.halfxai.com', p);
    expect(existsSync(p)).toBe(false);
  });

  it('a missing or corrupt file reads as empty', () => {
    expect(readCredentials('/nonexistent/x.json').servers).toEqual({});
  });

  it('lives in the right place per OS', () => {
    expect(configDir({}, 'linux', '/home/u')).toBe('/home/u/.config/memgate');
    expect(configDir({ XDG_CONFIG_HOME: '/x' }, 'linux', '/home/u')).toBe('/x/memgate');
    expect(configDir({}, 'darwin', '/Users/u')).toBe('/Users/u/.config/memgate');
    expect(configDir({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u')).toContain('memgate');
    expect(configDir({ MEMGATE_CONFIG_DIR: '/custom' }, 'linux', '/home/u')).toBe('/custom');
  });
});

describe('bridge picks its credentials', () => {
  it('uses MEMGATE_TOKEN first, then the stored sign-in for the default or the named server', () => {
    const p = tmp();
    expect(resolveAuth({ url: 'https://mem.halfxai.com/mcp', urlExplicit: false }, p)).toBeNull();
    saveCredential(cred('https://mem.halfxai.com'), p);
    const stored = resolveAuth({ url: 'https://mem.halfxai.com/mcp', urlExplicit: false }, p);
    expect(stored).toMatchObject({ source: 'stored', token: TOKEN, url: 'https://mem.halfxai.com/mcp' });
    const env = resolveAuth({ url: 'https://mem.halfxai.com/mcp', urlExplicit: false, token: 'mg_sk_' + 'e'.repeat(43) }, p);
    expect(env).toMatchObject({ source: 'env', token: 'mg_sk_' + 'e'.repeat(43) });
    // An explicit URL for a server we never signed in to does not borrow another server's token.
    expect(resolveAuth({ url: 'https://other.example.com/mcp', urlExplicit: true }, p)).toBeNull();
  });
});
