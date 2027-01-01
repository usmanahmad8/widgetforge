import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  buildPreviewCapabilityPath,
  buildPreviewCapabilityUrl,
  computeManifestHash,
  generatePreviewSecret,
  isPreviewCapabilityUrl,
  manifestV1Schema,
  parsePreviewCapabilityPath,
  parsePreviewCapabilityUrl,
  parsePreviewSessionUrl,
  PREVIEW_SESSION_TTL_MS,
  previewCapabilityUrlSchema,
  previewManifestDescriptorSchema,
  previewManifestV1Schema,
  previewSessionRequestSchema,
  previewSessionResponseSchema,
  previewSessionUrlSchema,
} from '../../src/index.js';

const goldenManifest = manifestV1Schema.parse(
  JSON.parse(readFileSync(new URL('../fixtures/golden-manifest.json', import.meta.url), 'utf8')),
);
const shadowPreview = previewManifestV1Schema.parse({
  ...goldenManifest,
  version: 0,
  ephemeral: true,
});
const iframePreview = previewManifestV1Schema.parse({
  ...shadowPreview,
  runtime: { ...shadowPreview.runtime, mode: 'sandboxed-iframe' },
});
const expiresAt = '2026-12-31T10:10:00.000Z';
const secret = generatePreviewSecret();

describe('preview manifest envelope', () => {
  it('has all production manifest fields plus version 0 and ephemeral true', () => {
    expect(PREVIEW_SESSION_TTL_MS).toBe(10 * 60 * 1000);
    expect(shadowPreview.version).toBe(0);
    expect(shadowPreview.ephemeral).toBe(true);
    expect(previewManifestV1Schema.safeParse(shadowPreview).success).toBe(true);
    expect(manifestV1Schema.safeParse(shadowPreview).success).toBe(false);
    expect(previewManifestV1Schema.safeParse({ ...shadowPreview, version: 1 }).success).toBe(false);
    expect(previewManifestV1Schema.safeParse({ ...shadowPreview, ephemeral: false }).success).toBe(
      false,
    );
    const { ephemeral: _ephemeral, ...missingEphemeral } = shadowPreview;
    expect(previewManifestV1Schema.safeParse(missingEphemeral).success).toBe(false);
    expect(
      previewManifestV1Schema.safeParse({ ...shadowPreview, allowedDomains: [] }).success,
    ).toBe(false);
  });
});

describe('preview capability URLs', () => {
  it('builds and parses /v/{previewSecret}/manifest.json URLs', () => {
    const path = buildPreviewCapabilityPath(secret);
    expect(path).toBe(`/v/${secret}/manifest.json`);
    expect(parsePreviewCapabilityPath(path)).toEqual({ previewSecret: secret });
    expect(parsePreviewCapabilityPath('/v/short/manifest.json')).toBeNull();
    expect(parsePreviewCapabilityPath(`/x/${secret}/manifest.json`)).toBeNull();
    expect(parsePreviewCapabilityPath(`/v/${secret}/manifest.json?x=1`)).toBeNull();

    const url = buildPreviewCapabilityUrl('https://preview-manifest.widgetforge.example', secret);
    expect(url).toBe(`https://preview-manifest.widgetforge.example/v/${secret}/manifest.json`);
    expect(isPreviewCapabilityUrl(url)).toBe(true);
    expect(parsePreviewCapabilityUrl(url)).toEqual({
      previewSecret: secret,
      path: `/v/${secret}/manifest.json`,
    });
    expect(previewCapabilityUrlSchema.parse(url)).toBe(url);
  });

  it.each([
    `http://preview-manifest.widgetforge.example/v/${secret}/manifest.json`,
    `https://preview-manifest.widgetforge.example/v/${secret}/manifest.json?x=1`,
    `https://preview-manifest.widgetforge.example/v/${secret}/manifest.json#frag`,
    `https://preview-manifest.widgetforge.example/v/${'A'.repeat(42)}/manifest.json`,
    `https://user:pass@preview-manifest.widgetforge.example/v/${secret}/manifest.json`,
  ])('rejects invalid capability URL %s', (url) => {
    expect(isPreviewCapabilityUrl(url)).toBe(false);
    expect(previewCapabilityUrlSchema.safeParse(url).success).toBe(false);
  });

  it('rejects invalid secrets and origins when building', () => {
    expect(() => buildPreviewCapabilityPath('short')).toThrow(RangeError);
    expect(() =>
      buildPreviewCapabilityUrl('http://preview-manifest.widgetforge.example', secret),
    ).toThrow(RangeError);
    expect(() =>
      buildPreviewCapabilityUrl(`https://preview-manifest.widgetforge.example/base`, secret),
    ).toThrow(RangeError);
  });
});

describe('preview session URL and DTOs', () => {
  it('keeps the preview token only in the fragment of an HTTPS preview URL', () => {
    const previewUrl = `https://preview.widgetforge.example/#${secret}`;
    expect(parsePreviewSessionUrl(previewUrl)).toEqual({ previewSecret: secret });
    expect(previewSessionUrlSchema.parse(previewUrl)).toBe(previewUrl);
    expect(
      previewSessionUrlSchema.safeParse(
        `https://preview.widgetforge.example/?token=${secret}#${secret}`,
      ).success,
    ).toBe(false);
    expect(
      previewSessionUrlSchema.safeParse(`https://preview.widgetforge.example/${secret}#${secret}`)
        .success,
    ).toBe(false);
    expect(
      previewSessionUrlSchema.safeParse(`http://preview.widgetforge.example/#${secret}`).success,
    ).toBe(false);
    expect(
      previewSessionUrlSchema.safeParse(`https://preview.widgetforge.example/#short`).success,
    ).toBe(false);
  });

  it('requires exactly one of draftRevision or config for preview sessions', () => {
    expect(previewSessionRequestSchema.parse({ draftRevision: 4 })).toEqual({ draftRevision: 4 });
    expect(previewSessionRequestSchema.parse({ config: { title: 'Draft' } })).toEqual({
      config: { title: 'Draft' },
    });
    for (const invalid of [
      {},
      { draftRevision: 4, config: {} },
      { draftRevision: 0 },
      { draftRevision: 1.5 },
      { config: [] },
      { config: null },
      { draftRevision: 4, extra: true },
    ]) {
      expect(previewSessionRequestSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  it('validates preview-session responses', () => {
    const response = previewSessionResponseSchema.parse({
      previewUrl: `https://preview.widgetforge.example/#${secret}`,
      expiresAt,
    });
    expect(response.expiresAt).toBe(expiresAt);
    expect(
      previewSessionResponseSchema.safeParse({
        previewUrl: `http://preview.widgetforge.example/#${secret}`,
        expiresAt,
      }).success,
    ).toBe(false);
    expect(
      previewSessionResponseSchema.safeParse({
        previewUrl: `https://preview.widgetforge.example/#${secret}`,
        expiresAt: '2026-12-31T10:10:00+00:00',
      }).success,
    ).toBe(false);
  });
});

describe('preview manifest descriptor capability contract', () => {
  it('accepts a shadow-dom preview without capability fields', () => {
    expect(previewManifestDescriptorSchema.parse({ manifest: shadowPreview, expiresAt })).toEqual({
      manifest: shadowPreview,
      expiresAt,
    });
    expect(
      previewManifestDescriptorSchema.safeParse({
        manifest: shadowPreview,
        expiresAt,
        previewManifestUrl: buildPreviewCapabilityUrl(
          'https://preview-manifest.widgetforge.example',
          secret,
        ),
        previewManifestHash: computeManifestHash(shadowPreview),
      }).success,
    ).toBe(false);
  });

  it('requires capability URL and matching hash for sandboxed-iframe previews', () => {
    const previewManifestUrl = buildPreviewCapabilityUrl(
      'https://preview-manifest.widgetforge.example',
      secret,
    );
    const previewManifestHash = computeManifestHash(iframePreview);
    const descriptor = {
      manifest: iframePreview,
      previewManifestUrl,
      previewManifestHash,
      expiresAt,
    };

    expect(previewManifestDescriptorSchema.parse(descriptor)).toEqual(descriptor);
    expect(
      previewManifestDescriptorSchema.safeParse({ manifest: iframePreview, expiresAt }).success,
    ).toBe(false);
    expect(
      previewManifestDescriptorSchema.safeParse({
        ...descriptor,
        previewManifestUrl: undefined,
      }).success,
    ).toBe(false);
    expect(
      previewManifestDescriptorSchema.safeParse({
        ...descriptor,
        previewManifestHash: `sha256:${'0'.repeat(64)}`,
      }).success,
    ).toBe(false);
    expect(
      previewManifestDescriptorSchema.safeParse({
        ...descriptor,
        previewManifestUrl: `http://preview-manifest.widgetforge.example/v/${secret}/manifest.json`,
      }).success,
    ).toBe(false);
    expect(
      previewManifestDescriptorSchema.safeParse({
        ...descriptor,
        extra: true,
      }).success,
    ).toBe(false);
  });
});
