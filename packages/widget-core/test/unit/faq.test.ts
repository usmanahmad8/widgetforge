import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  computeContentDigest,
  computeManifestHash,
  manifestV1Schema,
  previewManifestV1Schema,
  type ManifestV1,
} from '@widgetforge/shared-types';

import {
  FAQ_DEFAULTS,
  FAQ_LIMITS,
  FAQ_REGISTRY_ENTRY,
  FAQ_RUNTIME_MODE,
  FAQ_SCHEMA_VERSION,
  FAQ_TYPE_ID,
  FAQ_TYPE_VERSION,
  FAQ_VALIDATION_MESSAGES,
  faqConfigV1Schema,
  faqMigrationFixtureTemplateSchema,
  normalizeFaqConfig,
  registryBuildEntryExample,
  registryBuildKey,
  registryBuildManifestSchema,
  runtimeFromBuildEntry,
} from '../../src/index.js';

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8'));
}

function issueMessages(result: ReturnType<typeof faqConfigV1Schema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

const sampleConfig = faqConfigV1Schema.parse(loadFixture('faq-config-v1.sample.json'));
const sampleManifest = manifestV1Schema.parse(loadFixture('faq-manifest.sample.json'));
const buildManifest = registryBuildManifestSchema.parse(
  loadFixture('registry-build-manifest.json'),
);

describe('FAQ registry fixture metadata', () => {
  it('declares the trusted FAQ fixture identity, runtime mode, defaults, and limits', () => {
    expect(FAQ_REGISTRY_ENTRY).toMatchObject({
      typeId: 'faq',
      typeVersion: '1.0.0',
      latestSchemaVersion: 1,
      supportedSchemaVersions: [1],
      runtimeMode: 'shadow-dom',
    });
    expect(FAQ_TYPE_ID).toBe('faq');
    expect(FAQ_TYPE_VERSION).toBe('1.0.0');
    expect(FAQ_SCHEMA_VERSION).toBe(1);
    expect(FAQ_RUNTIME_MODE).toBe('shadow-dom');
    expect(FAQ_DEFAULTS).toEqual({
      title: 'Frequently asked questions',
      items: [],
      appearance: { theme: 'light', accentColor: '#2563eb' },
    });
    expect(FAQ_LIMITS).toEqual({
      titleMaxLength: 120,
      questionMaxLength: 200,
      answerMaxLength: 2000,
      maxItems: 20,
    });
  });
});

describe('FAQ config schema v1', () => {
  it('accepts the sample config and applies defaults deterministically', () => {
    expect(faqConfigV1Schema.parse(loadFixture('faq-config-v1.sample.json'))).toEqual(sampleConfig);
    expect(faqConfigV1Schema.parse({})).toEqual(FAQ_DEFAULTS);
    expect(normalizeFaqConfig({})).toEqual(FAQ_DEFAULTS);
  });

  it('trims text and normalizes accent color to lowercase', () => {
    const config = normalizeFaqConfig({
      title: '  Help  ',
      items: [{ question: '  Question?  ', answer: '  Answer.  ' }],
      appearance: { theme: 'dark', accentColor: '#ABCDEF' },
    });

    expect(config).toEqual({
      title: 'Help',
      items: [{ question: 'Question?', answer: 'Answer.' }],
      appearance: { theme: 'dark', accentColor: '#abcdef' },
    });
  });

  it('reports the documented validation messages and content limits', () => {
    expect(issueMessages(faqConfigV1Schema.safeParse({ title: '' }))).toContain(
      FAQ_VALIDATION_MESSAGES.title,
    );
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({ title: 'x'.repeat(FAQ_LIMITS.titleMaxLength + 1) }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.title);
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({
          items: Array.from({ length: FAQ_LIMITS.maxItems + 1 }, (_, index) => ({
            question: `Q${index}`,
            answer: `A${index}`,
          })),
        }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.items);
    expect(
      issueMessages(faqConfigV1Schema.safeParse({ items: [{ question: '', answer: 'A' }] })),
    ).toContain(FAQ_VALIDATION_MESSAGES.question);
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({
          items: [
            {
              question: 'Q'.repeat(FAQ_LIMITS.questionMaxLength + 1),
              answer: 'A',
            },
          ],
        }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.question);
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({
          items: [{ question: 'Q', answer: 'x'.repeat(FAQ_LIMITS.answerMaxLength + 1) }],
        }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.answer);
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({ appearance: { theme: 'dark', accentColor: 'blue' } }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.accentColor);
    expect(
      issueMessages(
        faqConfigV1Schema.safeParse({ appearance: { theme: 'sepia', accentColor: '#000000' } }),
      ),
    ).toContain(FAQ_VALIDATION_MESSAGES.theme);
  });

  it('rejects unknown fields at every level (strict schema)', () => {
    expect(faqConfigV1Schema.safeParse({ ...sampleConfig, extra: true }).success).toBe(false);
    expect(
      faqConfigV1Schema.safeParse({
        ...sampleConfig,
        items: [{ ...sampleConfig.items[0], script: 'alert(1)' }],
      }).success,
    ).toBe(false);
    expect(
      faqConfigV1Schema.safeParse({
        ...sampleConfig,
        appearance: { ...sampleConfig.appearance, extra: true },
      }).success,
    ).toBe(false);
    expect(faqConfigV1Schema.safeParse({ runtimeMode: 'sandboxed-iframe' }).success).toBe(false);
  });
});

describe('registry build manifest fixture', () => {
  it('pins faq@1.0.0 runtime bundle URL and SRI integrity', () => {
    const key = registryBuildKey(FAQ_TYPE_ID, FAQ_TYPE_VERSION);
    expect(key).toBe('faq@1.0.0');
    expect(buildManifest.buildManifestVersion).toBe(1);
    expect(buildManifest.entries[key]).toEqual(registryBuildEntryExample);
    expect(buildManifest.entries[key]).toMatchObject({
      typeId: 'faq',
      typeVersion: '1.0.0',
      runtimeMode: 'shadow-dom',
      supportedSchemaVersions: [1],
    });
  });

  it('bundle integrity is the real SRI hash of the fixture bundle placeholder', () => {
    const entry = buildManifest.entries['faq@1.0.0'];
    expect(entry).toBeDefined();
    const bundle = readFileSync(new URL('../../fixtures/faq.bundle.js', import.meta.url));
    const sri = `sha384-${createHash('sha384').update(bundle).digest('base64')}`;
    expect(entry?.integrity).toBe(sri);
  });

  it('rejects mismatched entry keys, missing schema versions, and invalid bundle metadata', () => {
    const entry = buildManifest.entries['faq@1.0.0'];
    expect(entry).toBeDefined();
    expect(
      registryBuildManifestSchema.safeParse({
        buildManifestVersion: 1,
        entries: { 'faq@9.9.9': entry },
      }).success,
    ).toBe(false);
    expect(
      registryBuildManifestSchema.safeParse({
        buildManifestVersion: 1,
        entries: { 'faq@1.0.0': { ...entry, supportedSchemaVersions: [] } },
      }).success,
    ).toBe(false);
    expect(
      registryBuildManifestSchema.safeParse({
        buildManifestVersion: 1,
        entries: { 'faq@1.0.0': { ...entry, bundleUrl: 'http://cdn.widgetforge.example/x.js' } },
      }).success,
    ).toBe(false);
    expect(
      registryBuildManifestSchema.safeParse({
        buildManifestVersion: 1,
        entries: { 'faq@1.0.0': { ...entry, integrity: 'not-sri' } },
      }).success,
    ).toBe(false);
  });
});

describe('sample manifest, hashes, and migration fixture template', () => {
  it('builds the sample FAQ manifest from the pinned build entry and validates as manifest v1', () => {
    const entry = buildManifest.entries['faq@1.0.0'];
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(sampleManifest).toMatchObject({
      manifestVersion: 1,
      type: { id: FAQ_TYPE_ID, version: FAQ_TYPE_VERSION, schemaVersion: FAQ_SCHEMA_VERSION },
      runtime: runtimeFromBuildEntry(entry),
      locale: 'en',
      config: sampleConfig,
    });
    expect(faqConfigV1Schema.parse(sampleManifest.config)).toEqual(sampleConfig);
    expect(computeManifestHash(sampleManifest)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(computeContentDigest(sampleManifest)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('derives a valid preview manifest from the sample without stored-version semantics', () => {
    const preview = previewManifestV1Schema.parse({
      ...sampleManifest,
      version: 0,
      ephemeral: true,
    });
    expect(preview.version).toBe(0);
    expect(preview.ephemeral).toBe(true);
    expect(manifestV1Schema.safeParse(preview).success).toBe(false);
    expect(computeManifestHash(preview)).not.toBe(computeManifestHash(sampleManifest));
  });

  it('ships a migration fixture template for the next schema version', () => {
    const template = faqMigrationFixtureTemplateSchema.parse(
      loadFixture('faq-migration-template.json'),
    );
    expect(template.fromSchemaVersion).toBe(1);
    expect(template.toSchemaVersion).toBe(2);
    expect(faqConfigV1Schema.parse(template.input)).toBeTruthy();
    expect(faqConfigV1Schema.parse(template.expected)).toBeTruthy();
    expect(
      faqMigrationFixtureTemplateSchema.safeParse({ ...template, toSchemaVersion: 3 }).success,
    ).toBe(false);
    expect(
      faqMigrationFixtureTemplateSchema.safeParse({ ...template, description: '' }).success,
    ).toBe(false);
  });

  it('sample manifest type matches the FAQ registry entry type', () => {
    const sample: ManifestV1 = manifestV1Schema.parse(sampleManifest);
    expect(sample.type).toEqual({
      id: FAQ_REGISTRY_ENTRY.typeId,
      version: FAQ_REGISTRY_ENTRY.typeVersion,
      schemaVersion: FAQ_REGISTRY_ENTRY.latestSchemaVersion,
    });
    expect(sample.runtime.mode).toBe(FAQ_REGISTRY_ENTRY.runtimeMode);
  });
});
