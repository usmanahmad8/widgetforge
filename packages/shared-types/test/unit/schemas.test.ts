import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import {
  buildManifestUrl,
  computeManifestHash,
  createErrorEnvelope,
  ERROR_CODES,
  manifestV1Schema,
  pointerV1Schema,
  previewManifestDescriptorSchema,
  previewManifestV1Schema,
  type ManifestV1,
  type PointerV1,
  type PreviewManifestV1,
} from '../../src/index.js';

type JsonObject = Record<string, unknown>;
type Validator = (data: unknown) => boolean;

interface AjvLike {
  addSchema(schema: object): unknown;
  getSchema(id: string): Validator | undefined;
}

type AjvConstructor = new (options?: Record<string, unknown>) => AjvLike;
type AddFormats = (ajv: AjvLike) => unknown;

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020') as AjvConstructor;
const addFormats = require('ajv-formats') as AddFormats;

function loadJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

const schemaFiles = [
  'pointer-v1.schema.json',
  'manifest-v1.schema.json',
  'preview-manifest.schema.json',
  'preview-manifest-descriptor.schema.json',
  'error-envelope.schema.json',
] as const;

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
for (const file of schemaFiles) {
  ajv.addSchema(loadJson(`../../schemas/${file}`) as JsonObject);
}

function validator(id: string): Validator {
  const validate = ajv.getSchema(id);
  if (!validate) {
    throw new Error(`Missing compiled schema ${id}`);
  }
  return (data: unknown) => Boolean(validate(data));
}

const validators = {
  pointer: validator('urn:widgetforge:schema:pointer:v1'),
  manifest: validator('urn:widgetforge:schema:manifest:v1'),
  previewManifest: validator('urn:widgetforge:schema:preview-manifest:v1'),
  previewDescriptor: validator('urn:widgetforge:schema:preview-manifest-descriptor:v1'),
  errorEnvelope: validator('urn:widgetforge:schema:error-envelope:v1'),
};

const golden = loadJson('../fixtures/golden-manifest.json') as ManifestV1;
const manifest: ManifestV1 = manifestV1Schema.parse(golden);
const previewManifest: PreviewManifestV1 = previewManifestV1Schema.parse({
  ...manifest,
  version: 0,
  ephemeral: true,
});
const iframePreview: PreviewManifestV1 = previewManifestV1Schema.parse({
  ...previewManifest,
  runtime: { ...previewManifest.runtime, mode: 'sandboxed-iframe' },
});

const pointer: PointerV1 = pointerV1Schema.parse({
  pointerVersion: 1,
  publicId: 'wf_WF7Q2M2KX4TDALP3V6N5R7S2T4',
  version: manifest.version,
  manifestUrl: buildManifestUrl('https://cdn.widgetforge.example', {
    deliveryId: manifest.deliveryId,
    version: manifest.version,
    manifestHash: computeManifestHash(manifest),
  }),
  manifestHash: computeManifestHash(manifest),
  runtimeMode: manifest.runtime.mode,
  allowedDomains: ['example.com', '*.example.org', '[::1]'],
  updatedAt: '2026-12-31T10:00:00.000Z',
});
const secret = 'A'.repeat(43);
const expiresAt = '2026-12-31T10:10:00.000Z';
const capabilityUrl = `https://preview-manifest.widgetforge.example/v/${secret}/manifest.json`;

function expectBothReject(
  label: string,
  checkJsonSchema: Validator,
  checkZod: (value: unknown) => { success: boolean },
  value: unknown,
): void {
  expect(checkJsonSchema(value), `JSON Schema should reject ${label}`).toBe(false);
  expect(checkZod(value).success, `Zod should reject ${label}`).toBe(false);
}

describe('JSON Schema artifacts compile under Draft 2020-12', () => {
  it('has unique $id values and compiles all five schemas', () => {
    const ids = schemaFiles.map((file) => (loadJson(`../../schemas/${file}`) as JsonObject).$id);
    expect(new Set(ids).size).toBe(schemaFiles.length);
    expect(Object.values(validators).every((validate) => typeof validate === 'function')).toBe(
      true,
    );
  });
});

describe('pointer v1 schema', () => {
  it('accepts a valid pointer in both JSON Schema and Zod', () => {
    expect(validators.pointer(pointer)).toBe(true);
    expect(pointerV1Schema.safeParse(pointer).success).toBe(true);
  });

  it.each([
    ['extra top-level property', { ...pointer, extra: true }],
    ['missing allowedDomains', (({ allowedDomains: _omit, ...rest }) => rest)(pointer)],
    ['bad publicId', { ...pointer, publicId: 'wf_short' }],
    ['zero version', { ...pointer, version: 0 }],
    ['non-integer version', { ...pointer, version: 1.5 }],
    ['uppercase manifest hash', { ...pointer, manifestHash: `sha256:${'A'.repeat(64)}` }],
    ['manifest hash without prefix', { ...pointer, manifestHash: 'a'.repeat(64) }],
    [
      'http manifest URL',
      { ...pointer, manifestUrl: pointer.manifestUrl.replace('https://', 'http://') },
    ],
    ['non-UTC updatedAt', { ...pointer, updatedAt: '2026-12-31T10:00:00+00:00' }],
    ['bad runtimeMode', { ...pointer, runtimeMode: 'light-dom' }],
    ['URL in allowedDomains', { ...pointer, allowedDomains: ['https://example.com'] }],
    ['uppercase host in allowedDomains', { ...pointer, allowedDomains: ['Example.com'] }],
    ['port in allowedDomains', { ...pointer, allowedDomains: ['example.com:443'] }],
    ['bare wildcard in allowedDomains', { ...pointer, allowedDomains: ['*'] }],
    ['invalid date in updatedAt', { ...pointer, updatedAt: '2026-02-30T10:00:00.000Z' }],
  ])('rejects %s', (label, value) => {
    if (label === 'invalid date in updatedAt') {
      // ajv-formats validates the date-time shape while Zod also performs calendar validation.
      expect(pointerV1Schema.safeParse(value).success).toBe(false);
      return;
    }
    expectBothReject(label, validators.pointer, (input) => pointerV1Schema.safeParse(input), value);
  });
});

describe('manifest v1 and preview manifest schemas', () => {
  it('accept a canonical stored manifest fixture', () => {
    expect(validators.manifest(manifest)).toBe(true);
    expect(manifestV1Schema.safeParse(manifest).success).toBe(true);
    expect(validators.previewManifest(manifest)).toBe(false);
    expect(previewManifestV1Schema.safeParse(manifest).success).toBe(false);
  });

  it('accept a preview manifest only in the preview envelope schema', () => {
    expect(validators.previewManifest(previewManifest)).toBe(true);
    expect(previewManifestV1Schema.safeParse(previewManifest).success).toBe(true);
    expect(validators.manifest(previewManifest)).toBe(false);
    expect(manifestV1Schema.safeParse(previewManifest).success).toBe(false);
  });

  it.each([
    ['extra top-level property', { ...manifest, extra: true }],
    ['leaked publicId', { ...manifest, publicId: pointer.publicId }],
    ['leaked allowedDomains', { ...manifest, allowedDomains: [] }],
    ['zero stored version', { ...manifest, version: 0 }],
    ['missing deliveryId', (({ deliveryId: _omit, ...rest }) => rest)(manifest)],
    [
      'HTTP bundle URL',
      {
        ...manifest,
        runtime: { ...manifest.runtime, bundle: 'http://cdn.widgetforge.example/x.js' },
      },
    ],
    ['bad SRI integrity', { ...manifest, runtime: { ...manifest.runtime, integrity: 'md5-abc' } }],
    ['bad runtime mode', { ...manifest, runtime: { ...manifest.runtime, mode: 'light-dom' } }],
    ['extra runtime field', { ...manifest, runtime: { ...manifest.runtime, extra: true } }],
    ['extra type field', { ...manifest, type: { ...manifest.type, extra: true } }],
    ['bad schemaVersion', { ...manifest, type: { ...manifest.type, schemaVersion: 0 } }],
    ['bad type version', { ...manifest, type: { ...manifest.type, version: '1.0' } }],
    ['bad type id', { ...manifest, type: { ...manifest.type, id: 'FAQ' } }],
    ['bad locale', { ...manifest, locale: 'en_US' }],
    ['offset timestamp', { ...manifest, publishedAt: '2026-12-31T10:00:00+00:00' }],
    ['array config', { ...manifest, config: [] }],
  ])('reject %s', (label, value) => {
    expectBothReject(
      label,
      validators.manifest,
      (input) => manifestV1Schema.safeParse(input),
      value,
    );
  });

  it.each([
    ['preview with version 1', { ...previewManifest, version: 1 }],
    ['preview with ephemeral false', { ...previewManifest, ephemeral: false }],
    ['preview missing ephemeral', (({ ephemeral: _omit, ...rest }) => rest)(previewManifest)],
    ['preview extra field', { ...previewManifest, extra: true }],
  ])('rejects %s', (label, value) => {
    expectBothReject(
      label,
      validators.previewManifest,
      (input) => previewManifestV1Schema.safeParse(input),
      value,
    );
  });
});

describe('preview manifest descriptor schema', () => {
  it('accepts shadow-dom preview without capability fields', () => {
    const descriptor = { manifest: previewManifest, expiresAt };
    expect(validators.previewDescriptor(descriptor)).toBe(true);
    expect(previewManifestDescriptorSchema.safeParse(descriptor).success).toBe(true);
  });

  it('requires preview capability URL + hash only for iframe previews', () => {
    const iframeDescriptor = {
      manifest: iframePreview,
      previewManifestUrl: capabilityUrl,
      previewManifestHash: computeManifestHash(iframePreview),
      expiresAt,
    };
    expect(validators.previewDescriptor(iframeDescriptor)).toBe(true);
    expect(previewManifestDescriptorSchema.safeParse(iframeDescriptor).success).toBe(true);

    const rejectedByJsonSchemaAndZod: Array<[string, unknown]> = [
      ['iframe missing capability', { manifest: iframePreview, expiresAt }],
      [
        'shadow-dom with capability URL',
        { manifest: previewManifest, previewManifestUrl: capabilityUrl, expiresAt },
      ],
      [
        'shadow-dom with capability hash',
        {
          manifest: previewManifest,
          previewManifestHash: computeManifestHash(previewManifest),
          expiresAt,
        },
      ],
      ['missing expiresAt', { manifest: previewManifest }],
      ['extra property', { manifest: previewManifest, expiresAt, extra: true }],
    ];
    for (const [label, value] of rejectedByJsonSchemaAndZod) {
      expectBothReject(
        label,
        validators.previewDescriptor,
        (input) => previewManifestDescriptorSchema.safeParse(input),
        value,
      );
    }
  });
});

describe('error envelope schema', () => {
  it('accepts the shared error factory envelope', () => {
    const envelope = createErrorEnvelope({
      code: 'WIDGET_CONFIG_INVALID',
      requestId: 'req_01JABCDEF123',
      details: { errors: [{ path: 'title', code: 'TOO_LONG', message: 'Too long.' }] },
    });
    expect(validators.errorEnvelope(envelope)).toBe(true);
  });

  it('agrees with the TypeScript error code catalog', () => {
    const schema = loadJson('../../schemas/error-envelope.schema.json') as {
      properties: { error: { properties: { code: { enum: string[] } } } };
    };
    expect(new Set(schema.properties.error.properties.code.enum)).toEqual(new Set(ERROR_CODES));
  });

  it.each([
    [
      'unknown code',
      { error: { code: 'SOMETHING_ELSE', message: 'x', requestId: 'req_12345678' } },
    ],
    ['missing requestId', { error: { code: 'NOT_FOUND', message: 'x' } }],
    ['bad requestId', { error: { code: 'NOT_FOUND', message: 'x', requestId: 'bad' } }],
    ['empty message', { error: { code: 'NOT_FOUND', message: '', requestId: 'req_12345678' } }],
    [
      'extra top-level property',
      { error: { code: 'NOT_FOUND', message: 'x', requestId: 'req_12345678' }, extra: true },
    ],
  ])('rejects %s', (label, value) => {
    expect(validators.errorEnvelope(value), label).toBe(false);
  });
});
