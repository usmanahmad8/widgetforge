import { z } from 'zod';

import {
  integritySchema,
  isHttpsUrl,
  positiveIntegerSchema,
  runtimeModeSchema,
  typeIdSchema,
  typeVersionSchema,
  type ManifestRuntime,
  type RuntimeMode,
} from '@widgetforge/shared-types';

export const FAQ_TYPE_ID = 'faq' as const;
export const FAQ_TYPE_VERSION = '1.0.0' as const;
export const FAQ_SCHEMA_VERSION = 1 as const;
export const FAQ_RUNTIME_MODE: RuntimeMode = 'shadow-dom';

export const FAQ_LIMITS = {
  titleMaxLength: 120,
  questionMaxLength: 200,
  answerMaxLength: 2000,
  maxItems: 20,
} as const;

export const FAQ_VALIDATION_MESSAGES = {
  title: `Title must be between 1 and ${FAQ_LIMITS.titleMaxLength} characters.`,
  items: `Add no more than ${FAQ_LIMITS.maxItems} questions.`,
  question: `Question must be between 1 and ${FAQ_LIMITS.questionMaxLength} characters.`,
  answer: `Answer must be between 1 and ${FAQ_LIMITS.answerMaxLength} characters.`,
  accentColor: 'Accent color must be a 6-digit hex color such as #2563eb.',
  theme: 'Theme must be light or dark.',
} as const;

export const FAQ_DEFAULTS = {
  title: 'Frequently asked questions',
  items: [],
  appearance: { theme: 'light', accentColor: '#2563eb' },
} as const;

const faqItemV1Schema = z.strictObject({
  question: z
    .string()
    .trim()
    .min(1, { error: FAQ_VALIDATION_MESSAGES.question })
    .max(FAQ_LIMITS.questionMaxLength, { error: FAQ_VALIDATION_MESSAGES.question }),
  answer: z
    .string()
    .trim()
    .min(1, { error: FAQ_VALIDATION_MESSAGES.answer })
    .max(FAQ_LIMITS.answerMaxLength, { error: FAQ_VALIDATION_MESSAGES.answer }),
});

const faqAppearanceV1Schema = z.strictObject({
  theme: z.enum(['light', 'dark'], { error: FAQ_VALIDATION_MESSAGES.theme }),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, { error: FAQ_VALIDATION_MESSAGES.accentColor })
    .transform((value) => value.toLowerCase()),
});

/** FAQ config schema v1: strict fields, bounded content, deterministic normalization. */
export const faqConfigV1Schema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1, { error: FAQ_VALIDATION_MESSAGES.title })
    .max(FAQ_LIMITS.titleMaxLength, { error: FAQ_VALIDATION_MESSAGES.title })
    .default(FAQ_DEFAULTS.title),
  items: z
    .array(faqItemV1Schema)
    .max(FAQ_LIMITS.maxItems, { error: FAQ_VALIDATION_MESSAGES.items })
    .default([]),
  appearance: faqAppearanceV1Schema.default({
    theme: FAQ_DEFAULTS.appearance.theme,
    accentColor: FAQ_DEFAULTS.appearance.accentColor,
  }),
});

export type FaqConfigV1 = z.output<typeof faqConfigV1Schema>;
export type FaqConfigV1Input = z.input<typeof faqConfigV1Schema>;

/** Validates, applies defaults, trims text, and lowercases the accent color. */
export function normalizeFaqConfig(input: unknown): FaqConfigV1 {
  return faqConfigV1Schema.parse(input);
}

export const FAQ_REGISTRY_ENTRY = {
  typeId: FAQ_TYPE_ID,
  displayName: 'FAQ',
  description: 'Frequently asked questions with expandable answers.',
  icon: 'help-circle',
  category: 'content',
  typeVersion: FAQ_TYPE_VERSION,
  latestSchemaVersion: FAQ_SCHEMA_VERSION,
  supportedSchemaVersions: [FAQ_SCHEMA_VERSION],
  runtimeMode: FAQ_RUNTIME_MODE,
  defaults: FAQ_DEFAULTS,
  limits: FAQ_LIMITS,
} as const;

export const registryBuildEntrySchema = z.strictObject({
  typeId: typeIdSchema,
  typeVersion: typeVersionSchema,
  runtimeMode: runtimeModeSchema,
  supportedSchemaVersions: z.array(positiveIntegerSchema).min(1),
  bundleUrl: z.string().refine(isHttpsUrl, {
    message: 'Bundle URL must be an absolute HTTPS URL without credentials.',
  }),
  integrity: integritySchema,
});

export function registryBuildKey(typeId: string, typeVersion: string): string {
  return `${typeId}@${typeVersion}`;
}

export const registryBuildManifestSchema = z
  .strictObject({
    buildManifestVersion: z.literal(1),
    entries: z.record(z.string(), registryBuildEntrySchema),
  })
  .superRefine((manifest, ctx) => {
    for (const [key, entry] of Object.entries(manifest.entries)) {
      if (key !== registryBuildKey(entry.typeId, entry.typeVersion)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', key],
          message: 'Registry build entry key must equal `${typeId}@${typeVersion}`.',
        });
      }
    }
  });

export const registryBuildEntryExample = registryBuildEntrySchema.parse({
  typeId: FAQ_TYPE_ID,
  typeVersion: FAQ_TYPE_VERSION,
  runtimeMode: FAQ_RUNTIME_MODE,
  supportedSchemaVersions: [FAQ_SCHEMA_VERSION],
  bundleUrl: 'https://cdn.widgetforge.example/sdk/v1/types/faq/1.0.0/faq.8b7c6d5e.js',
  integrity: 'sha384-xLYEtQlIfunGwxXN20Tfik5AFACX8wzTdTDkCy3hXu+b02222NJWUlmC8/vkLIAI',
});

export type RegistryBuildEntry = z.output<typeof registryBuildEntrySchema>;
export type RegistryBuildManifest = z.output<typeof registryBuildManifestSchema>;

/** Converts a pinned registry build entry into the output-only manifest runtime block. */
export function runtimeFromBuildEntry(entry: RegistryBuildEntry): ManifestRuntime {
  return {
    mode: entry.runtimeMode,
    bundle: entry.bundleUrl,
    integrity: entry.integrity,
  };
}

export const faqMigrationFixtureTemplateSchema = z
  .strictObject({
    fromSchemaVersion: positiveIntegerSchema,
    toSchemaVersion: positiveIntegerSchema,
    description: z.string().min(1),
    input: z.record(z.string(), z.unknown()),
    expected: z.record(z.string(), z.unknown()),
  })
  .superRefine((fixture, ctx) => {
    if (fixture.toSchemaVersion !== fixture.fromSchemaVersion + 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['toSchemaVersion'],
        message: 'FAQ migrations must advance exactly one schema version (vN -> vN+1).',
      });
    }
  });

export type FaqMigrationFixtureTemplate = z.output<typeof faqMigrationFixtureTemplateSchema>;
