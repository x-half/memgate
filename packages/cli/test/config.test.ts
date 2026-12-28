import { describe, expect, it } from 'vitest';
import { DEFAULT_URL, normalizeUrl, parseArgs } from '../src/config';

const TOKEN = 'mg_sk_' + 'a'.repeat(43);

describe('parseArgs', () => {
  it('reads the token and url from the environment', () => {
    const r = parseArgs([], { MEMGATE_TOKEN: TOKEN, MEMGATE_URL: 'https://mem.example.com' });
    expect(r).toEqual({ kind: 'run', config: { token: TOKEN, url: 'https://mem.example.com/mcp', check: false, tokenFromArgv: false, urlExplicit: true } });
  });
  it('prefers flags (both --flag value and --flag=value)', () => {
    const r = parseArgs(['--token', TOKEN, '--url=http://localhost:8787/mcp', '--check'], { MEMGATE_TOKEN: 'mg_sk_other' });
    expect(r).toMatchObject({ kind: 'run', config: { token: TOKEN, url: 'http://localhost:8787/mcp', check: true, tokenFromArgv: true } });
  });
  it('defaults the url and allows no token (the stored sign-in is used)', () => {
    expect(parseArgs([], { MEMGATE_TOKEN: TOKEN })).toMatchObject({ config: { url: DEFAULT_URL, urlExplicit: false } });
    expect(parseArgs([], {})).toMatchObject({ kind: 'run', config: { token: undefined } });
  });
  it('rejects malformed tokens, unknown flags/commands and insecure urls', () => {
    expect(parseArgs([], { MEMGATE_TOKEN: 'sk-abc' }).kind).toBe('error');
    expect(parseArgs(['--nope'], { MEMGATE_TOKEN: TOKEN }).kind).toBe('error');
    expect(parseArgs(['--url', 'http://evil.example.com'], { MEMGATE_TOKEN: TOKEN }).kind).toBe('error');
    expect(parseArgs(['--token'], {}).kind).toBe('error');
    expect(parseArgs(['frobnicate'], {}).kind).toBe('error');
  });
  it('parses subcommands and their options', () => {
    expect(parseArgs(['login', '--device'], {})).toMatchObject({ kind: 'command', command: 'login', options: { device: true, url: DEFAULT_URL } });
    expect(parseArgs(['setup', '--yes', '--oauth'], {})).toMatchObject({ kind: 'command', command: 'setup', options: { yes: true, oauth: true } });
    expect(parseArgs(['setup', '-y'], {})).toMatchObject({ options: { yes: true } });
    expect(parseArgs(['status'], {})).toMatchObject({ command: 'whoami' });
    expect(parseArgs(['logout', '--url', 'https://self.example.com'], {})).toMatchObject({ command: 'logout', options: { url: 'https://self.example.com/mcp', urlExplicit: true } });
  });
  it('handles help and version', () => {
    expect(parseArgs(['--help'], {}).kind).toBe('help');
    expect(parseArgs(['help'], {}).kind).toBe('help');
    expect(parseArgs(['-v'], {}).kind).toBe('version');
  });
});

describe('normalizeUrl', () => {
  it('appends /mcp to a bare origin and keeps explicit paths', () => {
    expect(normalizeUrl('https://mem.example.com')).toBe('https://mem.example.com/mcp');
    expect(normalizeUrl('https://mem.example.com/mcp')).toBe('https://mem.example.com/mcp');
  });
});
