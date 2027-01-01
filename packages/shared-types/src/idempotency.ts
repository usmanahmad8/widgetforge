import { canonicalizeJcs } from './jcs.js';
import { sha256Hex } from './hashing.js';

export type QueryPair = readonly [string, string];
export type CanonicalQueryInput =
  | string
  | URLSearchParams
  | readonly QueryPair[]
  | Readonly<Record<string, string | readonly string[] | undefined>>;

export interface IdempotencyFingerprintInput {
  /** HTTP method (case-insensitive; normalized to uppercase). */
  readonly method: string;
  /** Resolved request path including actual workspace/widget/version IDs; no query. */
  readonly path: string;
  readonly query?: CanonicalQueryInput | undefined;
  /** Parsed JSON request body; `undefined` means no body. */
  readonly body?: unknown;
  /** Raw If-Match precondition header value, if present. */
  readonly ifMatch?: string | null | undefined;
}

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  });
}

function collectQueryPairs(query: CanonicalQueryInput | undefined): QueryPair[] {
  if (query === undefined) {
    return [];
  }
  if (typeof query === 'string') {
    const params = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
    return [...params.entries()];
  }
  if (query instanceof URLSearchParams) {
    return [...query.entries()];
  }
  if (Array.isArray(query)) {
    return query.map(([name, value]) => [String(name), String(value)] as const);
  }
  const pairs: QueryPair[] = [];
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) {
      continue;
    }
    if (typeof value === 'string') {
      pairs.push([name, value]);
    } else {
      for (const item of value) {
        pairs.push([name, item]);
      }
    }
  }
  return pairs;
}

/**
 * Canonical query string: decoded pairs are re-encoded with RFC 3986 percent-encoding
 * (spaces as %20), sorted by encoded name then encoded value, and joined with '&'.
 * Duplicate names are preserved. An empty query is the empty string.
 */
export function canonicalizeQuery(query: CanonicalQueryInput | undefined): string {
  const encoded = collectQueryPairs(query).map(([name, value]) => ({
    name: encodeRfc3986(name),
    value: encodeRfc3986(value),
  }));
  encoded.sort((left, right) => {
    if (left.name !== right.name) {
      return left.name < right.name ? -1 : 1;
    }
    if (left.value !== right.value) {
      return left.value < right.value ? -1 : 1;
    }
    return 0;
  });
  return encoded.map(({ name, value }) => `${name}=${value}`).join('&');
}

/**
 * Canonical fingerprint payload (JCS text). The fingerprint is SHA-256 over this exact
 * UTF-8 text. The key string itself and principal/workspace IDs are intentionally not
 * part of the payload: the storage uniqueness scope is (workspaceId, principalId, key).
 */
export function buildIdempotencyFingerprintPayload(input: IdempotencyFingerprintInput): string {
  const method = input.method.trim().toUpperCase();
  if (!/^[A-Z]+$/.test(method)) {
    throw new RangeError('HTTP method must be a valid token.');
  }
  if (
    !input.path.startsWith('/') ||
    input.path.includes('?') ||
    input.path.includes('#') ||
    /\s/.test(input.path)
  ) {
    throw new RangeError(
      'Path must be a resolved request path without query, fragment, or whitespace.',
    );
  }
  const ifMatch =
    typeof input.ifMatch === 'string' && input.ifMatch.trim().length > 0
      ? input.ifMatch.trim()
      : null;
  const body = input.body === undefined ? null : canonicalizeJcs(input.body);
  return canonicalizeJcs({
    method,
    path: input.path,
    query: canonicalizeQuery(input.query),
    body,
    preconditionHeaders: { ifMatch },
  });
}

/** SHA-256 hex (64 chars, no `sha256:` prefix) of the canonical fingerprint payload. */
export function computeIdempotencyFingerprint(input: IdempotencyFingerprintInput): string {
  return sha256Hex(buildIdempotencyFingerprintPayload(input));
}

/** Storage scope key for the unique (workspaceId, principalId, key) idempotency constraint. */
export function idempotencyScopeKey(workspaceId: string, principalId: string, key: string): string {
  return JSON.stringify([workspaceId, principalId, key]);
}

/** 24-hour expiry from completion (the committed operation time). */
export function idempotencyExpiresAt(completedAt: Date): Date {
  if (Number.isNaN(completedAt.getTime())) {
    throw new RangeError('completedAt must be a valid Date.');
  }
  return new Date(completedAt.getTime() + IDEMPOTENCY_TTL_MS);
}

export interface StoredIdempotencyFingerprint {
  readonly requestFingerprint: string;
  readonly expiresAt: Date;
}

export interface IncomingIdempotencyFingerprint {
  readonly requestFingerprint: string;
  readonly now: Date;
}

export type IdempotencyLookupResult = 'absent' | 'expired' | 'replay' | 'conflict';

/**
 * Pure lookup classification within an already-scoped (workspace, principal, key) record.
 * Expiry is checked first (`expiresAt <= now` is treated as absent so the key can be
 * reused/replaced). Same fingerprint replays; a different fingerprint conflicts.
 * Concurrent duplicate reservation/transaction behavior is a persistence contract
 * (Phase 0.2/0.3): unique constraint + rollback + replay committed result.
 */
export function classifyIdempotencyRecord(
  record: StoredIdempotencyFingerprint | null,
  incoming: IncomingIdempotencyFingerprint,
): IdempotencyLookupResult {
  if (record === null) {
    return 'absent';
  }
  if (record.expiresAt.getTime() <= incoming.now.getTime()) {
    return 'expired';
  }
  return record.requestFingerprint === incoming.requestFingerprint ? 'replay' : 'conflict';
}
