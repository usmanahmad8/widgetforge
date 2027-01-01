import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  canonicalByteLength,
  canonicalizeJcs,
  canonicalManifestBytes,
  computeContentDigest,
  computeManifestHash,
  JcsCanonicalizationError,
  manifestV1Schema,
  MAX_MANIFEST_BYTES,
  MAX_POINTER_BYTES,
  pointerV1Schema,
  previewManifestV1Schema,
  type ManifestV1,
} from '../../src/index.js';

interface GoldenVectors {
  readonly canonicalManifest: string;
  readonly manifestHash: string;
  readonly contentDigest: string;
}

const golden = JSON.parse(
  readFileSync(new URL('../fixtures/golden-vectors.json', import.meta.url), 'utf8'),
) as GoldenVectors;
const goldenManifest = manifestV1Schema.parse(
  JSON.parse(readFileSync(new URL('../fixtures/golden-manifest.json', import.meta.url), 'utf8')),
);

function withChanges(changes: Partial<ManifestV1>): ManifestV1 {
  return { ...goldenManifest, ...changes };
}

describe('RFC 8785 JCS canonicalization', () => {
  it('sorts object keys by UTF-16 code units and is independent of insertion order', () => {
    const first = { '€': 4, a: 2, é: 3, '1': 1, '😀': 5 };
    const second = { '😀': 5, '1': 1, é: 3, a: 2, '€': 4 };

    expect(canonicalizeJcs(first)).toBe('{"1":1,"a":2,"é":3,"€":4,"😀":5}');
    expect(canonicalizeJcs(second)).toBe(canonicalizeJcs(first));
  });

  it('uses ECMAScript number serialization and normalizes negative zero', () => {
    expect(canonicalizeJcs([1e21, 1e-7, -0, 0.000001, 9007199254740992])).toBe(
      '[1e+21,1e-7,0,0.000001,9007199254740992]',
    );
    expect(canonicalizeJcs({ zero: -0 })).toBe('{"zero":0}');
  });

  it('escapes strings per JSON/ECMAScript rules', () => {
    expect(canonicalizeJcs({ s: 'line\n\t\u0001"\\' })).toBe('{"s":"line\\n\\t\\u0001\\"\\\\"}');
    expect(canonicalizeJcs('café 😀')).toBe('"café 😀"');
  });

  it('rejects values that are not valid JSON data', () => {
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      undefined,
      1n,
      () => undefined,
      new Date('2026-12-31T00:00:00.000Z'),
      new Map([['a', 1]]),
      '\ud800',
      // eslint-disable-next-line no-sparse-arrays
      [1, , 3],
    ]) {
      expect(() => canonicalizeJcs(value), String(value)).toThrow(JcsCanonicalizationError);
    }
    expect(() => canonicalizeJcs({ nested: { bad: undefined } })).toThrow(JcsCanonicalizationError);
  });
});

describe('manifest hashing', () => {
  it('matches the frozen golden vector for canonical bytes, manifestHash, and contentDigest', () => {
    const manifest = manifestV1Schema.parse(goldenManifest);

    expect(canonicalManifestBytes(manifest)).toBe(golden.canonicalManifest);
    expect(computeManifestHash(manifest)).toBe(golden.manifestHash);
    expect(computeContentDigest(manifest)).toBe(golden.contentDigest);
    expect(computeManifestHash(manifest)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(computeContentDigest(manifest)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('keeps sample manifest and pointer canonical sizes within cache limits', () => {
    expect(canonicalByteLength(goldenManifest)).toBeLessThan(MAX_MANIFEST_BYTES);
    const pointer = pointerV1Schema.parse({
      pointerVersion: 1,
      publicId: 'wf_WF7Q2M2KX4TDALP3V6N5R7S2T4',
      version: 1,
      manifestUrl: `https://cdn.widgetforge.example/m/${goldenManifest.deliveryId}/v/1/${golden.manifestHash.slice('sha256:'.length)}/manifest.json`,
      manifestHash: golden.manifestHash,
      runtimeMode: 'shadow-dom',
      allowedDomains: [],
      updatedAt: '2026-12-31T10:00:00.000Z',
    });
    expect(canonicalByteLength(pointer)).toBeLessThan(MAX_POINTER_BYTES);
  });

  it('changes both digests for every pinned input mutation', () => {
    const baseHash = computeManifestHash(goldenManifest);
    const baseDigest = computeContentDigest(goldenManifest);
    const mutations: ReadonlyArray<readonly [string, ManifestV1]> = [
      ['type.version', withChanges({ type: { ...goldenManifest.type, version: '1.0.1' } })],
      ['type.schemaVersion', withChanges({ type: { ...goldenManifest.type, schemaVersion: 2 } })],
      [
        'runtime.mode',
        withChanges({ runtime: { ...goldenManifest.runtime, mode: 'sandboxed-iframe' } }),
      ],
      [
        'runtime.bundle',
        withChanges({
          runtime: {
            ...goldenManifest.runtime,
            bundle: 'https://cdn.widgetforge.example/sdk/v1/types/faq/1.0.0/faq.remapped.js',
          },
        }),
      ],
      [
        'runtime.integrity',
        withChanges({
          runtime: {
            ...goldenManifest.runtime,
            integrity: `sha384-${'A'.repeat(64)}`,
          },
        }),
      ],
      ['config', withChanges({ config: { ...goldenManifest.config, title: 'Different title' } })],
      ['locale', withChanges({ locale: 'fr' })],
      ['deliveryId', withChanges({ deliveryId: 'wd_X4T2K7M7P3Q6R2S5V6W2Y4Z6B4' })],
    ];

    for (const [label, mutated] of mutations) {
      expect(manifestV1Schema.safeParse(mutated).success, label).toBe(true);
      expect(computeManifestHash(mutated), `${label} manifestHash`).not.toBe(baseHash);
      expect(computeContentDigest(mutated), `${label} contentDigest`).not.toBe(baseDigest);
    }
  });

  it('keeps contentDigest unchanged when only version or publishedAt changes', () => {
    const baseDigest = computeContentDigest(goldenManifest);

    for (const mutated of [
      withChanges({ version: 2 }),
      withChanges({ publishedAt: '2027-01-01T00:00:00.000Z' }),
    ]) {
      expect(manifestV1Schema.safeParse(mutated).success).toBe(true);
      expect(computeManifestHash(mutated)).not.toBe(computeManifestHash(goldenManifest));
      expect(computeContentDigest(mutated)).toBe(baseDigest);
    }
  });

  it('excludes mutable allowedDomains and publicId from the manifest digest', () => {
    const pointerBase = {
      pointerVersion: 1,
      publicId: 'wf_WF7Q2M2KX4TDALP3V6N5R7S2T4',
      version: goldenManifest.version,
      manifestUrl: `https://cdn.widgetforge.example/m/${goldenManifest.deliveryId}/v/${goldenManifest.version}/${golden.manifestHash.slice('sha256:'.length)}/manifest.json`,
      manifestHash: golden.manifestHash,
      runtimeMode: goldenManifest.runtime.mode,
      allowedDomains: [] as string[],
      updatedAt: '2026-12-31T10:00:00.000Z',
    };
    const pointerWithPolicy = { ...pointerBase, allowedDomains: ['example.com', '*.example.org'] };

    expect(pointerV1Schema.parse(pointerWithPolicy).allowedDomains).toEqual([
      'example.com',
      '*.example.org',
    ]);
    expect(computeContentDigest(goldenManifest)).toBe(golden.contentDigest);
    expect(computeManifestHash(goldenManifest)).toBe(golden.manifestHash);
    expect(manifestV1Schema.safeParse({ ...goldenManifest, allowedDomains: [] }).success).toBe(
      false,
    );
    expect(
      manifestV1Schema.safeParse({ ...goldenManifest, publicId: pointerBase.publicId }).success,
    ).toBe(false);
  });
});

describe('preview manifest envelope hashing', () => {
  const preview = previewManifestV1Schema.parse({
    ...goldenManifest,
    version: 0,
    ephemeral: true,
  });

  it('is accepted only by the preview schema, not the stored manifest schema', () => {
    expect(previewManifestV1Schema.safeParse(preview).success).toBe(true);
    expect(manifestV1Schema.safeParse(preview).success).toBe(false);
    expect(previewManifestV1Schema.safeParse(goldenManifest).success).toBe(false);
  });

  it('can be hashed but has no contentDigest semantics', () => {
    expect(computeManifestHash(preview)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(computeManifestHash(preview)).not.toBe(golden.manifestHash);
    expect(() => computeContentDigest(preview as unknown as ManifestV1)).toThrow(RangeError);
  });
});
