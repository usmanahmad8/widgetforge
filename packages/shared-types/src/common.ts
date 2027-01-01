import { z } from 'zod';

import { DELIVERY_ID_PATTERN, PREVIEW_SECRET_PATTERN, PUBLIC_ID_PATTERN } from './identifiers.js';

export const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const publicIdSchema = z
  .string()
  .regex(PUBLIC_ID_PATTERN, { error: 'Must be a wf_ Base32 public ID (wf_ + 26 A-Z2-7 chars).' });

export const deliveryIdSchema = z.string().regex(DELIVERY_ID_PATTERN, {
  error: 'Must be a wd_ Base32 delivery ID (wd_ + 26 A-Z2-7 chars).',
});

export const previewSecretSchema = z
  .string()
  .regex(PREVIEW_SECRET_PATTERN, { error: 'Must be a 43-character base64url preview secret.' });

/** True only for canonical UTC ISO-8601 timestamps produced by Date#toISOString. */
export function isUtcTimestamp(value: string): boolean {
  if (!UTC_TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

export const utcTimestampSchema = z
  .string()
  .regex(UTC_TIMESTAMP_PATTERN, {
    error: 'Must be a UTC ISO-8601 timestamp in YYYY-MM-DDTHH:mm:ss.sssZ format.',
  })
  .refine(isUtcTimestamp, { message: 'Must be a valid UTC ISO-8601 timestamp.' });

export const positiveIntegerSchema = z
  .number()
  .int({ error: 'Must be an integer.' })
  .min(1, { error: 'Must be at least 1.' });

export const nonNegativeIntegerSchema = z
  .number()
  .int({ error: 'Must be an integer.' })
  .min(0, { error: 'Must be at least 0.' });

export const sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, { error: 'Must be 64 lowercase hexadecimal characters.' });

export const sha256DigestSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/, { error: 'Must be a sha256:<64 lowercase hex> digest.' });

export const nonEmptyStringSchema = z.string().min(1, { error: 'Must not be empty.' });

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.href === value
    );
  } catch {
    return false;
  }
}
