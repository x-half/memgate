import { describe, expect, it } from 'vitest';
import { scanSensitive } from '../src/lib/filter';

const kinds = (s: string) => scanSensitive(s).map((h) => h.kind);

describe('sensitive filter: rejects secrets', () => {
  const cases: [string, string][] = [
    ['openai_key', 'my key is sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345'],
    ['openai_key', 'anthropic sk-ant-api03-abcdefghijklmnopqrstuvwxyz'],
    ['github_token', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    ['github_token', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz'],
    ['slack_token', 'slack xoxb-1234567890-abcdefghijkl'],
    ['aws_key', 'aws AKIAIOSFODNN7EXAMPLE in config'],
    ['google_key', 'AIzaSyA-1234567890abcdefghijklmnopqrstu'],
    ['private_key', '-----BEGIN PRIVATE KEY-----\nMIIEv...'],
    ['private_key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['private_key', '-----BEGIN OPENSSH PRIVATE KEY-----'],
    ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
    ['password_field', 'password: hunter22'],
    ['password_field', 'db_password=S3cr3t!x'],
    ['password_field', 'api_key = "abcd1234efgh"'],
    ['password_field', '我的邮箱密码是 Abc12345'],
    ['password_field', '登录密码：qwerty789'],
    ['credit_card', 'card 4111 1111 1111 1111 exp 12/29'],
    ['credit_card', 'Visa 4111111111111111'],
    ['credit_card', 'Mastercard 5555-5555-5555-4444'],
    ['credit_card', 'Amex 378282246310005'],
    ['credit_card', '银联卡 6222020000000000000'],
    ['cn_id', '身份证 11010519491231002X'],
    ['cn_id', 'ID: 11010519491231002x'],
    ['memgate_token', 'mg_sk_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd'],
    ['stripe_key', 'sk_live_51HabcdefghijklmnopQRSTUV'],
  ];
  for (const [kind, text] of cases) {
    it(`${kind}: ${text.slice(0, 40)}`, () => {
      expect(kinds(text)).toContain(kind);
    });
  }
});

describe('sensitive filter: avoids false positives', () => {
  const clean = [
    '用户喜欢喝燕麦拿铁，不加糖。',
    'Prefers TypeScript strict mode and pnpm workspaces.',
    'Uses a password manager: 1Password',
    '密码管理器：Bitwarden',
    'The password should be rotated every 90 days.',
    'Order number 2026122812345678 shipped', // 16 digits, not a card prefix
    'Unix timestamp 1735689600000 and 1735689600',
    'Phone +86 138 0013 8000',
    'Tracking id 4111111111111112', // Visa prefix but Luhn invalid
    'Build 20261228-1530-0042',
    'commit 9f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c',
    'Twitter snowflake 1872345678901234567',
    'ID 110105194912310022', // checksum wrong
    'skip the sk- prefix discussion',
    'risk-assessment-document',
    'Discussed JWT auth design (no token values).',
    'api key is kept in the vault, never in code',
    'password: [REDACTED]',
    'API_KEY=${OPENAI_API_KEY}',
    'uuid 550e8400-e29b-41d4-a716-446655440000',
  ];
  for (const text of clean) {
    it(`clean: ${text}`, () => {
      expect(scanSensitive(text)).toEqual([]);
    });
  }
});

describe('sensitive filter: review M2 gaps are closed', () => {
  const caught: [string, string][] = [
    ['password_field', 'my github password is Hunter2Secret!'],
    ['password_field', 'the wifi password was Tr0ub4dor'],
    ['password_field', '邮箱密码 Hunter2Secret'],
    ['password_field', '密码是abc12345'],
    ['credit_card', '卡号 ４１１１ １１１１ １１１１ １１１１'],
    ['credit_card', 'card 4111.1111.1111.1111'],
    ['openai_key', 'sk-\u200bproj-AbCdEfGhIjKlMnOpQrStUvWxYz012345'],
    ['github_token', 'ghp_abcdefghij\u2060klmnopqrstuvwxyz0123456789'],
    ['cn_id', '身份证 110101 19900307 7766'],
    ['cn_id', '身份证 110101-19900307-7766'],
    ['cn_id', '身份证 １１０１０１１９９００３０７７７６６'],
    ['credit_card', '银行卡号 6200000000000005'],
  ];
  for (const [kind, text] of caught) {
    it(`${kind}: ${JSON.stringify(text).slice(0, 48)}`, () => {
      expect(kinds(text)).toContain(kind);
    });
  }

  const clean = [
    '登录密码是用户自己设置的，存在1Password里',
    '会议口令为本周例会',
    '部署约定：api_key: 存放在环境变量里',
    'password: managed-by-bitwarden',
    '快递单号 6200000000000005',
    '订单号 6200000000000005 已发货',
    'Order 6011000000000004 shipped', // Discover-shaped, no card word
    'Uses a password manager: 1Password',
    'run pwd /home/user/project to check',
    'The password policy requires rotation',
    'version 1.2.3.4 and 10.0.0.1',
    'IPv4 192.168.100.200',
  ];
  for (const text of clean) {
    it(`clean: ${text}`, () => {
      expect(scanSensitive(text)).toEqual([]);
    });
  }
});
