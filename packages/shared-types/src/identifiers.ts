import { randomBytes } from 'node:crypto';

export const PUBLIC_ID_PATTERN = /^wf_[A-Z2-7]{26}$/;
export const DELIVERY_ID_PATTERN = /^wd_[A-Z2-7]{26}$/;
export const PREVIEW_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const MANIFEST_HASH_PATH_PATTERN = /^[0-9a-f]{64}$/;
export const SHA256_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{16,128}$/;
export const IF_MATCH_REVISION_PATTERN = /^"([1-9]\d*)"$/;
export const REQUEST_ID_PATTERN = /^req_[A-Za-z0-9]{8,64}$/;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 Base32 without padding (used for 128-bit identifier payloads). */
export function encodeBase32(bytes: Uint8Array): string {
  let buffer = 0;
  let bits = 0;
  let output = '';

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return output;
}

export function generatePublicId(): string {
  return `wf_${encodeBase32(randomBytes(16))}`;
}

export function generateDeliveryId(): string {
  return `wd_${encodeBase32(randomBytes(16))}`;
}

export function generatePreviewSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function isPublicId(value: string): boolean {
  return PUBLIC_ID_PATTERN.test(value);
}

export function isDeliveryId(value: string): boolean {
  return DELIVERY_ID_PATTERN.test(value);
}

export function isPreviewSecret(value: string): boolean {
  return PREVIEW_SECRET_PATTERN.test(value);
}

export function isManifestHashPath(value: string): boolean {
  return MANIFEST_HASH_PATH_PATTERN.test(value);
}

export function isSha256Digest(value: string): boolean {
  return SHA256_DIGEST_PATTERN.test(value);
}

export function isIdempotencyKey(value: string): boolean {
  return IDEMPOTENCY_KEY_PATTERN.test(value);
}

/** Extracts the 64-hex path component from a `sha256:` digest, or null if invalid. */
export function stripSha256Prefix(digest: string): string | null {
  if (!SHA256_DIGEST_PATTERN.test(digest)) {
    return null;
  }
  return digest.slice('sha256:'.length);
}

/** Formats a 64-hex digest as `sha256:<hex>`. Throws RangeError for invalid hex. */
export function formatSha256Digest(hex: string): string {
  if (!MANIFEST_HASH_PATH_PATTERN.test(hex)) {
    throw new RangeError('Digest path segment must be 64 lowercase hexadecimal characters.');
  }
  return `sha256:${hex}`;
}

/** Formats a draft revision as a strong If-Match header: `"<revision>"`. */
export function formatIfMatchRevision(revision: number): string {
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new RangeError('Draft revision must be a positive safe integer.');
  }
  return `"${revision}"`;
}

/** Parses `If-Match: "<revision>"` to a positive integer revision, or null. */
export function parseIfMatchRevision(header: string): number | null {
  const match = IF_MATCH_REVISION_PATTERN.exec(header);
  if (!match?.[1]) {
    return null;
  }
  const revision = Number(match[1]);
  return Number.isSafeInteger(revision) ? revision : null;
}
