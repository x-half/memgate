import { z } from 'zod';
import { LIMITS } from './limits';

export const TOPIC_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MEMORY_ID_RE = /^mem_[0-9A-Za-z]{22}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const noControl = (s: string) => !CONTROL.test(s);
/**
 * Full-width letters and digits (ＡＢＣ１２３) are folded to ASCII on write so they match queries,
 * which are NFKC-normalized. Only alphanumerics are folded: Chinese full-width punctuation
 * (，。；：（）) is part of the text and is kept as written.
 */
const foldWidth = (s: string) => s.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
/** Length in Unicode code points, so a Chinese character counts as one. */
const len = (s: string) => [...s].length;

export const topicSchema = z
  .string()
  .trim()
  .min(1, 'topic is required')
  .max(LIMITS.topicMax, `topic must be at most ${LIMITS.topicMax} characters`)
  .regex(TOPIC_RE, 'topic must be a lowercase slug like "work-prefs" or "project-x" (a-z, 0-9, single hyphens)');

export const memoryIdSchema = z.string().trim().regex(MEMORY_ID_RE, 'id must be a memory id like "mem_…" returned by MemGate');

const tagSchema = z
  .string()
  .trim()
  .min(1, 'tags cannot be empty strings')
  .refine((s) => len(s) <= LIMITS.tagMax, `each tag must be at most ${LIMITS.tagMax} characters`)
  .refine((s) => noControl(s) && !/[\n\r\t]/.test(s), 'tags cannot contain control characters or newlines');

export const upsertInput = z
  .object({
    id: memoryIdSchema.optional(),
    topic: topicSchema,
    title: z
      .string()
      .trim()
      .min(1, 'title is required')
      .refine((s) => len(s) <= LIMITS.titleMax, `title must be at most ${LIMITS.titleMax} characters`)
      .refine((s) => noControl(s) && !/[\n\r]/.test(s), 'title must be a single line without control characters')
      .transform(foldWidth),
    content: z
      .string()
      .trim()
      .min(1, 'content is required')
      .refine((s) => len(s) <= LIMITS.contentMax, `content must be at most ${LIMITS.contentMax} characters; split it into several memories`)
      .refine(noControl, 'content cannot contain control characters')
      .transform(foldWidth),
    tags: z
      .array(tagSchema)
      .max(LIMITS.tagsMax, `at most ${LIMITS.tagsMax} tags`)
      .default([])
      .transform((tags) => [...new Set(tags.map(foldWidth))]),
    session_id: z
      .string()
      .trim()
      .max(LIMITS.sessionIdMax, `session_id must be at most ${LIMITS.sessionIdMax} characters`)
      .refine(noControl, 'session_id cannot contain control characters')
      .optional(),
  })
  .strict();

export const searchInput = z
  .object({
    query: z
      .string()
      .trim()
      .min(1, 'query is required')
      .refine((s) => len(s) <= LIMITS.queryMax, `query must be at most ${LIMITS.queryMax} characters`)
      .refine((s) => noControl(s), 'query cannot contain control characters'),
    topic: topicSchema.optional(),
    limit: z.number().int().min(1).max(LIMITS.searchMax, `limit must be between 1 and ${LIMITS.searchMax}`).default(LIMITS.searchDefault),
  })
  .strict();

export const readTopicInput = z.object({ topic: topicSchema }).strict();

export const archiveInput = z
  .object({
    id: memoryIdSchema,
    reason: z
      .string()
      .trim()
      .refine((s) => len(s) <= LIMITS.reasonMax, `reason must be at most ${LIMITS.reasonMax} characters`)
      .refine(noControl, 'reason cannot contain control characters')
      .optional(),
  })
  .strict();

export const briefInput = z.object({}).strict();

export type UpsertInput = z.infer<typeof upsertInput>;
export type SearchInput = z.infer<typeof searchInput>;

/** Human/AI-readable summary of a zod error. */
export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((i) => {
      const path = i.path.length ? i.path.join('.') : 'arguments';
      if (i.code === 'unrecognized_keys') return `unknown field(s): ${i.keys.join(', ')}`;
      if (i.code === 'invalid_type') return `${path}: expected ${i.expected}`;
      return `${path}: ${i.message}`;
    })
    .join('; ');
}
