import { z } from 'zod';

import {
  deliveryIdSchema,
  isHttpsUrl,
  positiveIntegerSchema,
  utcTimestampSchema,
} from './common.js';

export const TYPE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
export const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
export const SRI_PATTERN = /^sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}$/;
export const LOCALE_PATTERN = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

export const RUNTIME_MODES = ['shadow-dom', 'sandboxed-iframe'] as const;
export const runtimeModeSchema = z.enum(RUNTIME_MODES);

export const MAX_POINTER_BYTES = 4 * 1024;
export const MAX_MANIFEST_BYTES = 320 * 1024;
export const MAX_CONFIG_DEPTH = 16;

export const typeIdSchema = z.string().regex(TYPE_ID_PATTERN, {
  error: 'Must be a lowercase type ID: a-z, 0-9, and hyphens, starting with a letter.',
});

export const typeVersionSchema = z.string().regex(SEMVER_PATTERN, {
  error: 'Must be a valid SemVer 2.0.0 version.',
});

export const integritySchema = z.string().regex(SRI_PATTERN, {
  error: 'Must be a supported SRI integrity value (sha256, sha384, or sha512).',
});

export const bundleUrlSchema = z
  .string()
  .refine(isHttpsUrl, { message: 'Bundle URL must be an absolute HTTPS URL without credentials.' });

export const manifestTypeSchema = z.strictObject({
  id: typeIdSchema,
  version: typeVersionSchema,
  schemaVersion: positiveIntegerSchema,
});

export const manifestRuntimeSchema = z.strictObject({
  mode: runtimeModeSchema,
  bundle: bundleUrlSchema,
  integrity: integritySchema,
});

export const configObjectSchema = z.record(z.string(), z.unknown());

const manifestCommonFields = {
  manifestVersion: z.literal(1),
  deliveryId: deliveryIdSchema,
  publishedAt: utcTimestampSchema,
  type: manifestTypeSchema,
  runtime: manifestRuntimeSchema,
  locale: z.string().regex(LOCALE_PATTERN, { error: 'Must be a valid locale tag.' }),
  config: configObjectSchema,
};

/** Immutable stored production manifest v1. `version` is a positive stored version. */
export const manifestV1Schema = z.strictObject({
  ...manifestCommonFields,
  version: positiveIntegerSchema,
});

/** Ephemeral preview manifest envelope. Never accepted as a stored production manifest. */
export const previewManifestV1Schema = z.strictObject({
  ...manifestCommonFields,
  version: z.literal(0),
  ephemeral: z.literal(true),
});

export type RuntimeMode = z.output<typeof runtimeModeSchema>;
export type ManifestType = z.output<typeof manifestTypeSchema>;
export type ManifestRuntime = z.output<typeof manifestRuntimeSchema>;
export type ManifestV1 = z.output<typeof manifestV1Schema>;
export type PreviewManifestV1 = z.output<typeof previewManifestV1Schema>;
export type ManifestV1Input = z.input<typeof manifestV1Schema>;
