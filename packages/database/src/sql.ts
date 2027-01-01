import type { Prisma, PrismaClient } from './generated/prisma/client.js';

/**
 * Minimal raw-SQL client contract satisfied by both PrismaClient and an interactive
 * transaction client (Prisma.TransactionClient). Primitives that accept SqlClient run
 * inside whatever transaction the caller already opened.
 */
export type SqlClient = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;

/** Interactive Prisma transaction client passed to `executeIdempotently` callbacks. */
export type TransactionClient = Prisma.TransactionClient;

/** Connected Prisma client created by `createDatabaseClient`. */
export type DatabaseClient = PrismaClient;

/** True only for plain JSON-style objects (excludes arrays, Dates, class instances, null). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function assertValidDate(value: Date, label: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError(`${label} must be a valid Date.`);
  }
  return value;
}

export function assertPositiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer.`);
  }
  return value;
}

export function assertNonEmptyTrimmed(value: string, label: string, maxLength?: number): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`${label} must be a non-empty string.`);
  }
  if (maxLength !== undefined && value.length > maxLength) {
    throw new RangeError(`${label} must be at most ${maxLength} characters.`);
  }
  return value;
}

/** Serializes a JSON value for a `::jsonb` parameter, rejecting non-serializable values. */
export function serializeJsonb(value: unknown, label: string): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value === undefined ? null : value);
  } catch {
    throw new TypeError(`${label} must be JSON-serializable.`);
  }
  if (serialized === undefined) {
    throw new TypeError(`${label} must be JSON-serializable.`);
  }
  return serialized;
}
