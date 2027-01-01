import { z } from 'zod';

import {
  formatIfMatchRevision,
  IDEMPOTENCY_KEY_PATTERN,
  parseIfMatchRevision,
} from './identifiers.js';

export const IF_MATCH_HEADER = 'If-Match';
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const RETRY_AFTER_HEADER = 'Retry-After';
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

export const idempotencyKeySchema = z.string().regex(IDEMPOTENCY_KEY_PATTERN, {
  error: 'Idempotency-Key must be 16-128 visible ASCII characters with no whitespace.',
});

export const ifMatchHeaderSchema = z
  .string()
  .regex(/^"[1-9]\d*"$/, { error: 'If-Match must be a single quoted positive draft revision.' })
  .refine((value) => parseIfMatchRevision(value) !== null, {
    message: 'If-Match revision is out of range.',
  });

export { formatIfMatchRevision, parseIfMatchRevision };
