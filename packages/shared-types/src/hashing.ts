import { createHash } from 'node:crypto';

import { canonicalizeJcs } from './jcs.js';
import type { ManifestV1, PreviewManifestV1 } from './manifest.js';

export const MANIFEST_HASH_PREFIX = 'sha256:';

/** Lowercase hexadecimal SHA-256 of UTF-8 text or raw bytes. */
export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** `sha256:<64 lowercase hex>` digest of UTF-8 text or raw bytes. */
export function sha256Digest(data: string | Uint8Array): string {
  return `${MANIFEST_HASH_PREFIX}${sha256Hex(data)}`;
}

/** Exact canonical JCS bytes (as a UTF-8 string) for a manifest. */
export function canonicalManifestBytes(manifest: ManifestV1 | PreviewManifestV1): string {
  return canonicalizeJcs(manifest);
}

/**
 * Hash of the exact canonical manifest bytes:
 * `"sha256:" + hex(SHA-256(JCS(manifest)))`.
 */
export function computeManifestHash(manifest: ManifestV1 | PreviewManifestV1): string {
  return sha256Digest(canonicalManifestBytes(manifest));
}

/**
 * Content digest of a stored manifest with ONLY `version` and `publishedAt` removed:
 * `"sha256:" + hex(SHA-256(JCS(manifest without version/publishedAt)))`.
 * `allowedDomains` is never part of a manifest (it lives in the pointer).
 */
export function computeContentDigest(manifest: ManifestV1): string {
  if ('ephemeral' in manifest || manifest.version === 0) {
    throw new RangeError('Preview manifests do not have contentDigest semantics.');
  }
  const { version: _version, publishedAt: _publishedAt, ...content } = manifest;
  return sha256Digest(canonicalizeJcs(content));
}

/** UTF-8 byte length of the canonical JCS representation. */
export function canonicalByteLength(value: unknown): number {
  return Buffer.byteLength(canonicalizeJcs(value), 'utf8');
}
