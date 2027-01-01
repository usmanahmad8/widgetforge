import { z } from 'zod';

import {
  positiveIntegerSchema,
  publicIdSchema,
  sha256DigestSchema,
  utcTimestampSchema,
} from './common.js';
import { isDeliveryId, stripSha256Prefix } from './identifiers.js';
import { runtimeModeSchema } from './manifest.js';

export const ALLOWED_DOMAIN_PATTERN =
  /^(?:\[[0-9a-f:]+\]|(?:\*\.)?(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/;

export const MANIFEST_PATH_PATTERN =
  /^\/m\/(wd_[A-Z2-7]{26})\/v\/([1-9]\d*)\/([0-9a-f]{64})\/manifest\.json$/;
export const MANIFEST_URL_PATTERN =
  /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\/m\/wd_[A-Z2-7]{26}\/v\/[1-9]\d*\/[0-9a-f]{64}\/manifest\.json$/;

export const allowedDomainPatternSchema = z.string().regex(ALLOWED_DOMAIN_PATTERN, {
  error:
    'Must be a lowercase hostname or *.hostname without scheme, port, or path (IP literals allowed).',
});

export const manifestUrlSchema = z
  .string()
  .regex(MANIFEST_URL_PATTERN, {
    error:
      'Must be an HTTPS manifest URL with shape /m/{deliveryId}/v/{version}/{manifestHash}/manifest.json.',
  })
  .refine(isManifestUrl, { message: 'Manifest URL must be a valid absolute HTTPS URL.' });

export interface ManifestUrlParts {
  readonly deliveryId: string;
  readonly version: number;
  readonly manifestHashPath: string;
  readonly manifestHash: string;
}

export interface ManifestPathParams {
  readonly deliveryId: string;
  readonly version: number;
  readonly manifestHash: string;
}

/** Parses a canonical immutable manifest URL into its path components, or returns null. */
export function parseManifestUrl(value: string): ManifestUrlParts | null {
  if (!MANIFEST_URL_PATTERN.test(value)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    url.href !== value
  ) {
    return null;
  }
  const match = MANIFEST_PATH_PATTERN.exec(url.pathname);
  if (!match) {
    return null;
  }
  const [, deliveryId, versionText, manifestHashPath] = match;
  if (!deliveryId || !versionText || !manifestHashPath) {
    return null;
  }
  const version = Number(versionText);
  if (!Number.isSafeInteger(version)) {
    return null;
  }
  return {
    deliveryId,
    version,
    manifestHashPath,
    manifestHash: `sha256:${manifestHashPath}`,
  };
}

export function isManifestUrl(value: string): boolean {
  return parseManifestUrl(value) !== null;
}

/** Builds the immutable manifest path from validated/parsed components. */
export function buildManifestPath(params: ManifestPathParams): string {
  if (!isDeliveryId(params.deliveryId)) {
    throw new RangeError('deliveryId must match wd_ + 26 Base32 characters.');
  }
  if (!Number.isSafeInteger(params.version) || params.version < 1) {
    throw new RangeError('version must be a positive safe integer.');
  }
  const hashPath = stripSha256Prefix(params.manifestHash);
  if (!hashPath) {
    throw new RangeError('manifestHash must be a sha256:<64 lowercase hex> digest.');
  }
  return `/m/${params.deliveryId}/v/${params.version}/${hashPath}/manifest.json`;
}

/** Builds `https://<cdn-origin>/m/{deliveryId}/v/{version}/{hash}/manifest.json`. */
export function buildManifestUrl(cdnBaseUrl: string, params: ManifestPathParams): string {
  let base: URL;
  try {
    base = new URL(cdnBaseUrl);
  } catch {
    throw new RangeError('CDN base URL must be a valid absolute HTTPS origin.');
  }
  if (
    base.protocol !== 'https:' ||
    base.username.length > 0 ||
    base.password.length > 0 ||
    base.search.length > 0 ||
    base.hash.length > 0 ||
    (base.pathname !== '/' && base.pathname !== '')
  ) {
    throw new RangeError('CDN base URL must be a valid absolute HTTPS origin without path/query.');
  }
  return `${base.origin}${buildManifestPath(params)}`;
}

export const pointerV1Schema = z.strictObject({
  pointerVersion: z.literal(1),
  publicId: publicIdSchema,
  version: positiveIntegerSchema,
  manifestUrl: manifestUrlSchema,
  manifestHash: sha256DigestSchema,
  runtimeMode: runtimeModeSchema,
  allowedDomains: z.array(allowedDomainPatternSchema),
  updatedAt: utcTimestampSchema,
});

export type PointerV1 = z.output<typeof pointerV1Schema>;
export type PointerV1Input = z.input<typeof pointerV1Schema>;
