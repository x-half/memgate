/** Product limits. Kept in one place so docs, validation and tests agree. */
export const LIMITS = {
  maxBodyBytes: 64 * 1024,
  titleMax: 120,
  contentMax: 4000,
  tagsMax: 10,
  tagMax: 32,
  topicMax: 48,
  sessionIdMax: 128,
  reasonMax: 200,
  queryMax: 200,
  searchDefault: 5,
  searchMax: 20,
  readTopicMax: 50,
  activeMemoriesPerUser: 2000,
  /** Active + archived: archiving does not free storage. */
  totalMemoriesPerUser: 5000,
  /** UTF-8 bytes of topic + title + content + tags across all of a user's memories. */
  storageBytesPerUser: 10 * 1024 * 1024,
  /** Active bearer tokens + active OAuth authorizations. */
  activeTokensPerUser: 25,
  /** Token rows kept per user, revoked ones included; the oldest revoked rows are pruned beyond this. */
  tokenRowsPerUser: 60,
  /** Per token (Workers Rate Limiting binding, per location; D1 counter when the binding is absent). */
  writesPerMinute: 60,
  readsPerMinute: 600,
  /** Per user across all tokens. */
  userWritesPerMinute: 120,
  /** Strict daily cap per user (D1 counter). */
  userWritesPerDay: 2000,
  initializePerMinute: 30,
  mcpSessionsPerToken: 20,
  consoleSessionsPerUser: 10,
  /** Audit retention: rows older than this, or beyond the per-user cap (oldest first), are pruned daily. */
  auditRetentionDays: 180,
  auditMaxPerUser: 50000,
  /** Rows deleted per statement when deleting an account or pruning, so no statement runs long. */
  deleteChunk: 2000,
  /** Minimum gap between OAuth grant reconciliations (a KV list) per user. */
  oauthReconcileEveryMs: 5 * 60 * 1000,
  /** last_used_at is written at most this often per token. */
  touchEveryMs: 10 * 60 * 1000,
  registrationsPerHourPerIp: 30,
  consoleWritesPerMinute: 30,
  sessionTtlMs: 30 * 24 * 3600 * 1000,
  mcpSessionIdleMs: 7 * 24 * 3600 * 1000,
  /** memgate-cli login: loopback one-time code lifetime (single use, PKCE-bound). */
  cliCodeTtlMs: 5 * 60 * 1000,
  /** memgate-cli login --device: device/user code lifetime and minimum polling interval. */
  deviceCodeTtlMs: 10 * 60 * 1000,
  devicePollIntervalS: 5,
  /** Unauthenticated device-code requests per client IP per hour. */
  deviceCodesPerHourPerIp: 20,
  /** Code exchanges / device polls per client IP per minute. */
  cliExchangesPerMinutePerIp: 60,
  /** CLI approvals (loopback 授权 clicks and device approvals) per user per 10 minutes. */
  cliApprovalsPer10Min: 10,
  /** Typed user-code lookups per user per 10 minutes (brute-force guard on /device). */
  deviceLookupsPer10Min: 20,
  /** An OAuth row younger than this is never reconciled: KV grant listings are eventually consistent. */
  oauthReconcileGraceMs: 120 * 1000,
} as const;
