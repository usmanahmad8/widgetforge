import { describe, expect, it } from 'vitest';

import {
  buildManifestPath,
  buildManifestUrl,
  DELIVERY_ID_PATTERN,
  encodeBase32,
  formatIfMatchRevision,
  formatSha256Digest,
  generateDeliveryId,
  generatePreviewSecret,
  generatePublicId,
  IDEMPOTENCY_KEY_PATTERN,
  isDeliveryId,
  isIdempotencyKey,
  isManifestHashPath,
  isManifestUrl,
  isPreviewSecret,
  isPublicId,
  isSha256Digest,
  MANIFEST_HASH_PATH_PATTERN,
  parseIfMatchRevision,
  parseManifestUrl,
  PREVIEW_SECRET_PATTERN,
  PUBLIC_ID_PATTERN,
  stripSha256Prefix,
} from '../../src/index.js';

const DELIVERY_ID = 'wd_X4T2K7M7P3Q6R2S5V6W2Y4Z6B3';
const HASH_HEX = '4c1f0d9ab8e7f6a5c4b3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1';
const DIGEST = `sha256:${HASH_HEX}`;

describe('identifier formats and generation', () => {
  it('encodes RFC 4648 Base32 without padding', () => {
    expect(encodeBase32(new Uint8Array(16))).toBe('A'.repeat(26));
    expect(encodeBase32(Buffer.from('foo', 'utf8'))).toBe('MZXW6');
  });

  it('generates 128-bit Base32 public/delivery IDs and 256-bit base64url preview secrets', () => {
    const publicIds = new Set<string>();
    const deliveryIds = new Set<string>();
    const secrets = new Set<string>();

    for (let index = 0; index < 100; index += 1) {
      const publicId = generatePublicId();
      const deliveryId = generateDeliveryId();
      const secret = generatePreviewSecret();
      expect(publicId).toMatch(PUBLIC_ID_PATTERN);
      expect(deliveryId).toMatch(DELIVERY_ID_PATTERN);
      expect(secret).toMatch(PREVIEW_SECRET_PATTERN);
      publicIds.add(publicId);
      deliveryIds.add(deliveryId);
      secrets.add(secret);
    }

    expect(publicIds.size).toBe(100);
    expect(deliveryIds.size).toBe(100);
    expect(secrets.size).toBe(100);
  });

  it('matches the documented regexes', () => {
    expect(PUBLIC_ID_PATTERN.source).toBe('^wf_[A-Z2-7]{26}$');
    expect(DELIVERY_ID_PATTERN.source).toBe('^wd_[A-Z2-7]{26}$');
    expect(PREVIEW_SECRET_PATTERN.source).toBe('^[A-Za-z0-9_-]{43}$');
    expect(MANIFEST_HASH_PATH_PATTERN.source).toBe('^[0-9a-f]{64}$');
    expect(IDEMPOTENCY_KEY_PATTERN.test('a'.repeat(16))).toBe(true);
    expect(IDEMPOTENCY_KEY_PATTERN.test('a'.repeat(128))).toBe(true);
  });

  it.each(['wf_WF7Q2M2KX4TDALP3V6N5R7S2T4', 'wd_X4T2K7M7P3Q6R2S5V6W2Y4Z6B3'])(
    'accepts the design example identifier %s',
    (value) => {
      expect(isPublicId(value) || isDeliveryId(value)).toBe(true);
    },
  );

  it.each([
    '',
    'wf_short',
    'WF_WF7Q2M2KX4TDALP3V6N5R7S2T4',
    'wf_wf7q2m2kx4tdalp3v6n5r7s2t4',
    'wf_WF7Q2M2KX4TDALP3V6N5R7S2T48',
    'xwf_WF7Q2M2KX4TDALP3V6N5R7S2T4',
  ])('rejects invalid public IDs (%s)', (value) => {
    expect(isPublicId(value)).toBe(false);
  });

  it.each(['wd_short', 'wd_x4t2k7m7p3q6r2s5v6w2y4z6b3', 'xx_X4T2K7M7P3Q6R2S5V6W2Y4Z6B3'])(
    'rejects invalid delivery IDs (%s)',
    (value) => {
      expect(isDeliveryId(value)).toBe(false);
    },
  );

  it('validates preview secrets and digest formats', () => {
    expect(isPreviewSecret('A'.repeat(43))).toBe(true);
    expect(isPreviewSecret('A'.repeat(42))).toBe(false);
    expect(isPreviewSecret('A'.repeat(44))).toBe(false);
    expect(isPreviewSecret(`${'A'.repeat(42)}!`)).toBe(false);
    expect(isManifestHashPath(HASH_HEX)).toBe(true);
    expect(isManifestHashPath(HASH_HEX.toUpperCase())).toBe(false);
    expect(isManifestHashPath(DIGEST)).toBe(false);
    expect(isSha256Digest(DIGEST)).toBe(true);
    expect(isSha256Digest(`sha256:${HASH_HEX.toUpperCase()}`)).toBe(false);
    expect(stripSha256Prefix(DIGEST)).toBe(HASH_HEX);
    expect(stripSha256Prefix(HASH_HEX)).toBeNull();
    expect(formatSha256Digest(HASH_HEX)).toBe(DIGEST);
    expect(() => formatSha256Digest('bad')).toThrow(RangeError);
  });

  it('formats and parses strong If-Match draft revisions', () => {
    expect(formatIfMatchRevision(1)).toBe('"1"');
    expect(formatIfMatchRevision(42)).toBe('"42"');
    expect(parseIfMatchRevision('"42"')).toBe(42);
    expect(parseIfMatchRevision('42')).toBeNull();
    expect(parseIfMatchRevision('"0"')).toBeNull();
    expect(parseIfMatchRevision('"04"')).toBeNull();
    expect(parseIfMatchRevision('W/"42"')).toBeNull();
    expect(parseIfMatchRevision('*')).toBeNull();
    expect(() => formatIfMatchRevision(0)).toThrow(RangeError);
    expect(() => formatIfMatchRevision(1.5)).toThrow(RangeError);
  });

  it('validates Idempotency-Key as 16-128 visible ASCII characters', () => {
    const uuid = '3f6f2c1e-8a1f-4f14-9a6c-7c2d3d4e5f60';
    expect(isIdempotencyKey(uuid)).toBe(true);
    expect(isIdempotencyKey('a'.repeat(15))).toBe(false);
    expect(isIdempotencyKey('a'.repeat(129))).toBe(false);
    expect(isIdempotencyKey('has space in the key value')).toBe(false);
    expect(isIdempotencyKey('tab\tseparated-key-value')).toBe(false);
  });
});

describe('immutable manifest URLs', () => {
  const parts = { deliveryId: DELIVERY_ID, version: 7, manifestHash: DIGEST };
  const expectedPath = `/m/${DELIVERY_ID}/v/7/${HASH_HEX}/manifest.json`;
  const expectedUrl = `https://cdn.widgetforge.example${expectedPath}`;

  it('builds the exact immutable path and URL', () => {
    expect(buildManifestPath(parts)).toBe(expectedPath);
    expect(buildManifestUrl('https://cdn.widgetforge.example', parts)).toBe(expectedUrl);
    expect(buildManifestUrl('https://cdn.widgetforge.example/', parts)).toBe(expectedUrl);
    expect(parseManifestUrl(expectedUrl)).toEqual({
      deliveryId: DELIVERY_ID,
      version: 7,
      manifestHashPath: HASH_HEX,
      manifestHash: DIGEST,
    });
    expect(isManifestUrl(expectedUrl)).toBe(true);
  });

  it('rejects malformed components when building', () => {
    expect(() =>
      buildManifestPath({ ...parts, deliveryId: 'wf_WF7Q2M2KX4TDALP3V6N5R7S2T4' }),
    ).toThrow(RangeError);
    expect(() => buildManifestPath({ ...parts, version: 0 })).toThrow(RangeError);
    expect(() => buildManifestPath({ ...parts, version: 1.5 })).toThrow(RangeError);
    expect(() => buildManifestPath({ ...parts, manifestHash: HASH_HEX.toUpperCase() })).toThrow(
      RangeError,
    );
    expect(() => buildManifestUrl('http://cdn.widgetforge.example', parts)).toThrow(RangeError);
    expect(() => buildManifestUrl('https://cdn.widgetforge.example/base', parts)).toThrow(
      RangeError,
    );
    expect(() => buildManifestUrl('https://user:pass@cdn.widgetforge.example', parts)).toThrow(
      RangeError,
    );
  });

  it.each([
    expectedUrl.replace('https://', 'http://'),
    expectedUrl.replace('/v/7/', '/v/0/'),
    expectedUrl.replace('/manifest.json', '/manifest.json?x=1'),
    expectedUrl.replace('/manifest.json', '/other.json'),
    expectedUrl.replace('/m/', '/x/'),
    expectedUrl.replace('/v/7/', '/v/7/extra/'),
    expectedUrl.replace('cdn.widgetforge.example', 'CDN.widgetforge.example'),
  ])('rejects invalid manifest URL %s', (url) => {
    expect(parseManifestUrl(url)).toBeNull();
    expect(isManifestUrl(url)).toBe(false);
  });
});
