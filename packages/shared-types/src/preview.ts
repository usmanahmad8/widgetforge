import { z } from 'zod';

import { sha256DigestSchema, utcTimestampSchema } from './common.js';
import { computeManifestHash } from './hashing.js';
import { isPreviewSecret } from './identifiers.js';
import { configObjectSchema, previewManifestV1Schema } from './manifest.js';

export const PREVIEW_SESSION_TTL_MS = 10 * 60 * 1000;

export const PREVIEW_CAPABILITY_PATH_PATTERN = /^\/v\/([A-Za-z0-9_-]{43})\/manifest\.json$/;
export const PREVIEW_CAPABILITY_URL_PATTERN =
  /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\/v\/[A-Za-z0-9_-]{43}\/manifest\.json$/;

export const previewSessionUrlPattern = /^https:\/\/[^/?#]+\/[^?#]*#([A-Za-z0-9_-]{43})$/;

export function buildPreviewCapabilityPath(previewSecret: string): string {
  if (!isPreviewSecret(previewSecret)) {
    throw new RangeError('previewSecret must be 43 base64url characters.');
  }
  return `/v/${previewSecret}/manifest.json`;
}

export function parsePreviewCapabilityPath(
  path: string,
): { readonly previewSecret: string } | null {
  const match = PREVIEW_CAPABILITY_PATH_PATTERN.exec(path);
  return match?.[1] ? { previewSecret: match[1] } : null;
}

/** True for an HTTPS capability URL with the exact `/v/{previewSecret}/manifest.json` path. */
export function isPreviewCapabilityUrl(value: string): boolean {
  if (!PREVIEW_CAPABILITY_URL_PATTERN.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.search.length === 0 &&
      url.hash.length === 0
    );
  } catch {
    return false;
  }
}

export function parsePreviewCapabilityUrl(
  value: string,
): { readonly previewSecret: string; readonly path: string } | null {
  if (!isPreviewCapabilityUrl(value)) {
    return null;
  }
  const url = new URL(value);
  const parsed = parsePreviewCapabilityPath(url.pathname);
  return parsed ? { ...parsed, path: url.pathname } : null;
}

/** Builds an HTTPS preview capability URL on the configured preview-manifest host. */
export function buildPreviewCapabilityUrl(
  previewManifestOrigin: string,
  previewSecret: string,
): string {
  let base: URL;
  try {
    base = new URL(previewManifestOrigin);
  } catch {
    throw new RangeError('Preview manifest origin must be a valid absolute HTTPS origin.');
  }
  if (
    base.protocol !== 'https:' ||
    base.username.length > 0 ||
    base.password.length > 0 ||
    base.search.length > 0 ||
    base.hash.length > 0 ||
    (base.pathname !== '/' && base.pathname !== '')
  ) {
    throw new RangeError('Preview manifest origin must be HTTPS without path, query, or fragment.');
  }
  return `${base.origin}${buildPreviewCapabilityPath(previewSecret)}`;
}

export const previewCapabilityUrlSchema = z
  .string()
  .regex(PREVIEW_CAPABILITY_URL_PATTERN, {
    error: 'Must be an HTTPS preview manifest URL: /v/{previewSecret}/manifest.json.',
  })
  .refine(isPreviewCapabilityUrl, { message: 'Must be a valid preview capability URL.' });

/**
 * A preview-shell URL carries the 256-bit session token only in the URL fragment.
 * The token must not appear in the path or query string.
 */
export function parsePreviewSessionUrl(value: string): { readonly previewSecret: string } | null {
  if (!previewSessionUrlPattern.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.search.length > 0
    ) {
      return null;
    }
    const previewSecret = url.hash.slice(1);
    if (!isPreviewSecret(previewSecret)) {
      return null;
    }
    if (url.pathname.includes(previewSecret)) {
      return null;
    }
    return { previewSecret };
  } catch {
    return null;
  }
}

export const previewSessionUrlSchema = z
  .string()
  .regex(previewSessionUrlPattern, {
    error: 'Must be an HTTPS preview URL with a 43-character base64url token in the fragment.',
  })
  .refine((value) => parsePreviewSessionUrl(value) !== null, {
    message: 'Preview URL must carry its token only in the fragment (not path or query).',
  });

export const previewSessionRequestSchema = z.union([
  z.strictObject({ draftRevision: z.number().int().min(1) }),
  z.strictObject({ config: configObjectSchema }),
]);

export const previewSessionResponseSchema = z.strictObject({
  previewUrl: previewSessionUrlSchema,
  expiresAt: utcTimestampSchema,
});

export type PreviewSessionRequest = z.output<typeof previewSessionRequestSchema>;
export type PreviewSessionResponse = z.output<typeof previewSessionResponseSchema>;

export const previewManifestDescriptorSchema = z
  .strictObject({
    manifest: previewManifestV1Schema,
    previewManifestUrl: previewCapabilityUrlSchema.optional(),
    previewManifestHash: sha256DigestSchema.optional(),
    expiresAt: utcTimestampSchema,
  })
  .superRefine((descriptor, ctx) => {
    const requiresCapability = descriptor.manifest.runtime.mode === 'sandboxed-iframe';
    if (requiresCapability) {
      if (!descriptor.previewManifestUrl) {
        ctx.addIssue({
          code: 'custom',
          path: ['previewManifestUrl'],
          message: 'Iframe-mode previews require a preview manifest capability URL.',
        });
      }
      if (!descriptor.previewManifestHash) {
        ctx.addIssue({
          code: 'custom',
          path: ['previewManifestHash'],
          message: 'Iframe-mode previews require a preview manifest hash.',
        });
      } else if (descriptor.previewManifestHash !== computeManifestHash(descriptor.manifest)) {
        ctx.addIssue({
          code: 'custom',
          path: ['previewManifestHash'],
          message: 'previewManifestHash must equal sha256(JCS(preview manifest)).',
        });
      }
    } else {
      if (descriptor.previewManifestUrl) {
        ctx.addIssue({
          code: 'custom',
          path: ['previewManifestUrl'],
          message: 'Shadow-DOM previews must not include a preview manifest capability URL.',
        });
      }
      if (descriptor.previewManifestHash) {
        ctx.addIssue({
          code: 'custom',
          path: ['previewManifestHash'],
          message: 'Shadow-DOM previews must not include a preview manifest hash.',
        });
      }
    }
  });

export type PreviewManifestDescriptor = z.output<typeof previewManifestDescriptorSchema>;

export interface PreviewManifestCapability {
  readonly previewManifestUrl: string;
  readonly previewManifestHash: string;
  readonly expiresAt: string;
  readonly previewSecret: string;
}
